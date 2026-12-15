export async function testMenu(ui, invoke) {
  const graph = ui.editor.graph
  const layer = graph.getDefaultParent()
  const label = '窗口间复制 🎨'
  const check = (ok, step) => { if (!ok) throw new Error('menu: ' + step) }
  const send = (type, data) => {
    const event = new Event(type, {bubbles: true, cancelable: true})
    Object.defineProperty(event, 'clipboardData', {value: data})
    return !document.activeElement.dispatchEvent(event)
  }
  async function select(cell) {
    graph.clearSelection()
    await invoke('test_select_all')
    for (let i=0; i<40 && !graph.isCellSelected(cell); i++) await new Promise(resolve=>setTimeout(resolve,25))
    check(graph.getSelectionCell() === cell, 'native Cmd+A in focused window')
    await invoke('report',{message:'PASS native Cmd+A'})
  }
  const data = new DataTransfer()
  const field = document.createElement('input')
  field.value = 'editing'
  document.body.appendChild(field)
  field.focus()
  window.desktopMenu('selectAll')
  check(field.selectionStart === 0 && field.selectionEnd === field.value.length, 'text selection')
  check(!send('copy', data), 'leave native text editing alone')
  field.remove()
  graph.container.focus()
  check(graph.getChildVertices(layer).length === 0, 'expected a blank test diagram')
  if (window.__TAURI__.webviewWindow.getCurrentWebviewWindow().label === 'main') {
    const cell = graph.insertVertex(layer, null, label, 20, 20, 140, 45)
    await select(cell)
    const bytes = await window.desktopMenu('copyAsImage')
    check(new Uint8Array(bytes).slice(0, 4).join(',') === '137,80,78,71', 'AppKit PNG')
    const image = new DataTransfer()
    image.setData('text/html', '<span>placeholder</span>')
    image.items.add(new File([bytes], 'clipboard.png', {type: 'image/png'}))
    check(send('paste', image), 'capture image paste')
    for (let i=0; i<100 && graph.getChildVertices(layer).length < 2; i++) {
      await new Promise(resolve=>setTimeout(resolve,25))
    }
    const bitmap = graph.getChildVertices(layer).find(c => c !== cell)
    check(bitmap && graph.getCellStyle(bitmap).image?.startsWith('data:image/png'), 'paste PNG instead of HTML')
    graph.removeCells([bitmap])
    graph.setSelectionCell(cell)
    await invoke('report', {message: 'PASS private AppKit PNG copy and image paste'})
    check(send('copy', data), 'capture copy')
    const text = data.getData('text/plain')
    check(text.includes('mxGraphModel') && text.includes(label), 'diagram XML')
    await invoke('test_clipboard', {text})
    check(send('cut', data) && !graph.model.contains(cell), 'cut')
    window.desktopMenu('undo')
    check(graph.model.contains(cell), 'undo')
    window.desktopMenu('redo')
    check(!graph.model.contains(cell), 'redo')
    await invoke('report', {message: 'PASS menu copy'})
  } else {
    data.setData('text/plain', await invoke('test_clipboard', {text: null}))
    check(send('paste', data), 'capture paste')
    const pasted = graph.getSelectionCell()
    check(pasted?.value === label && pasted.geometry.width === 140, 'AppKit cross-window graph')
    await select(pasted)
    data.setData('text/plain', '纯文本')
    check(send('paste', data) && pasted.value === '纯文本', 'plain text label')
    graph.removeCells([pasted])
    await invoke('report', {message: 'PASS menu paste'})
  }
}
