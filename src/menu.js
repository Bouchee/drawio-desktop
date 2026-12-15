window.installMenu = ui => {
  const graph = ui.editor.graph
  const invoke = window.__TAURI__.core.invoke
  const editingText = () => {
    const el = document.activeElement
    return graph.isEditing() || (el && el !== ui.clipboardElt && el !== ui.typingShim && ui.isTextInputElement(el))
  }
  const openWindow = command => invoke(command).catch(error => ui.handleError({message: String(error)}))
  ui.actions.get('open').funct = () => openWindow('open_window')
  ui.actions.get('close').funct = () => window.desktopClose()
  window.desktopMenu = command => {
    if (editingText() && ['undo', 'redo', 'selectAll'].includes(command)) {
      return document.execCommand(command)
    }
    if (ui.dialog) return
    if (command === 'pdfAutosave') return ui.desktopPdfAutosave()
    if (command === 'new') return openWindow('new_window')
    const action = ui.actions.get(command)
    if (action?.isEnabled()) return action.funct()
  }

  // Cocoa can dispatch a menu click without the Meta keydown that arms draw.io's clipboard element.
  const canvas = () => !ui.dialog && !editingText() && graph.isEnabled() && !graph.isMouseDown
  for (const type of ['beforecopy', 'beforecut', 'beforepaste']) {
    document.addEventListener(type, event => {
      if (canvas() && (type === 'beforepaste' || !graph.isSelectionEmpty())) event.preventDefault()
    }, true)
  }
  for (const type of ['copy', 'cut']) {
    document.addEventListener(type, event => {
      if (!canvas() || !event.clipboardData || graph.isSelectionEmpty()) return
      event.stopImmediatePropagation()
      const cut = type === 'cut'
      let cells = graph.getSelectionCells()
      if (cut) cells = graph.getCutCells(cells)
      cells = mxUtils.sortCells(graph.getExportableCells(graph.model.getTopmostCells(cells)))
      if (!cells.length) return
      const xml = mxUtils.getXml(graph.encodeCells(cells))
      event.clipboardData.setData('text/plain', xml)
      event.preventDefault()
      mxClipboard.copy(graph, cells)
      graph.lastPasteXml = cut ? null : xml
      graph.pasteCounter = 0
      if (cut) graph.removeCells(cells, false)
    }, true)
  }
  document.addEventListener('paste', event => {
    if (!canvas() || !event.clipboardData) return
    event.stopImmediatePropagation()
    event.preventDefault()
    ui.pasteCells(event, document.createElement('div'), true, true)
  }, true)
}
