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
    if (command === 'fontBook') return openWindow('font_book')
    if (command === 'newLibrary') return ui.showLibraryDialog(null,null,null,null,App.MODE_DEVICE)
    if (command === 'openLibrary') return ui.pickLibrary(App.MODE_DEVICE)
    if (command === 'new') return openWindow('new_window')
    const action = ui.actions.get(command)
    if (action?.isEnabled()) return action.funct()
  }

  // Keep the application-wide menu in sync with the focused editor.
  const toggles = ['grid', 'guides']
  const dynamic = ['undo', 'redo', 'duplicate', 'group', 'ungroup', 'copyAsImage', ...toggles]
  let pending = false
  function syncMenu() {
    if (pending) return
    pending = true
    queueMicrotask(() => {
      pending = false
      const text = editingText()
      const enabled = dynamic.filter(id => text
        ? id === 'undo' || id === 'redo'
        : !ui.dialog && ui.actions.get(id)?.isEnabled())
      const checked = toggles.filter(id => ui.actions.get(id)?.isSelected())
      invoke('update_menu', {enabled, checked}).catch(console.error)
    })
  }
  for (const id of dynamic) ui.actions.get(id)?.addListener('stateChanged', syncMenu)
  ui.addListener('gridEnabledChanged', syncMenu)
  ui.addListener('guidesEnabledChanged', syncMenu)
  ui.editor.addListener('fileLoaded', syncMenu)
  ui.editor.addListener('hideDialog', syncMenu)
  window.addEventListener('focus', syncMenu)
  document.addEventListener('focusin', syncMenu)
  document.addEventListener('focusout', syncMenu)
  syncMenu()

  // Leave normal Cmd+C editable. Use AppKit for PNG because canvas rendering
  // can outlive the user gesture required by WKWebView's clipboard API.
  ui.copyImage = async (cells, xml, scale = 4, border = 10, transparent, theme) => {
    try {
      const canvas = await new Promise((resolve, reject) => ui.editor.exportToCanvas(
        resolve, null, null, null, reject, null, null, scale ?? 4,
        transparent ?? (graph.background == null || graph.background === mxConstants.NONE),
        null, null, null, border ?? 10, null, null, theme ?? (Editor.isDarkMode() ? 'dark' : 'light'),
        null, cells.length ? cells : null))
      const data = ui.createImageDataUri(canvas, xml, 'png').split(',')[1]
      return await invoke('copy_png', {data})
    } catch (error) {
      ui.handleError({message: error?.message || String(error)})
    }
  }
  ui.actions.get('copyAsImage').funct = () => ui.copyImage(
    mxUtils.sortCells(graph.model.getTopmostCells(graph.getSelectionCells())))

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
    // Office can supply an HTML placeholder alongside a real bitmap.
    const image = Array.from(event.clipboardData.files).find(file => /^image\/(png|jpeg)$/i.test(file.type))
    if (image && !/^(<|%3C)(mxGraphModel|mxfile)/i.test(event.clipboardData.getData('text/plain'))) {
      const point = graph.getInsertPoint()
      return ui.importFiles([image], point.x, point.y, ui.maxImageSize)
    }
    ui.pasteCells(event, document.createElement('div'), true, true)
  }, true)
}
