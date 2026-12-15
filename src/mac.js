;(() => {
  const ready = window.installMenu
  window.installMenu = ui => {
    ready(ui)
    const invoke = window.__TAURI__.core.invoke
    const fail = error => ui.handleError({message:String(error)})
    const graph = ui.editor.graph
    const open = graph.openLink
    graph.openLink = function(href, ...args) {
      if (!/^\s*(https?:|mailto:)/i.test(href)) return open.call(this,href,...args)
      invoke('open_external',{url:href}).catch(fail)
      return window
    }
    document.addEventListener('click', event => {
      const link = event.target.closest?.('a[href]')
      if (!event.defaultPrevented && link && /^(https?:|mailto:)/i.test(link.href)) {
        event.preventDefault()
        graph.openLink(link.href)
      }
    })
    window.addEventListener('focus', () => {
      invoke('local_fonts').then(fonts => { Editor.localFonts = fonts }).catch(fail)
    })
    const job = window.launchTransform
    if (job?.layout || job?.normalize) {
      const apply = () => {
        ui.editor.removeListener(apply)
        window.transformDiagram(ui,job).catch(fail)
      }
      ui.editor.addListener('fileLoaded', apply)
    }
  }
})()
