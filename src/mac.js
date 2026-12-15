// WebKit may report en-US even when macOS prefers a different language.
window.systemDiagramLanguage = () => {
  const tag = (window.desktopLocale || navigator.language).toLowerCase()
  if (/^zh-(hant|tw|hk|mo)\b/.test(tag)) return 'zh-tw'
  const base = tag.split('-')[0]
  if (base === 'nb' || base === 'nn') return 'no'
  return mxLanguageMap[tag] ? tag : mxLanguageMap[base] ? base : 'en'
}

window.installMac = ui => {
  const invoke = window.__TAURI__.core.invoke
  const fail = error => ui.handleError({message:String(error)})
  const refreshFonts = () => invoke('local_fonts').then(fonts => { Editor.localFonts = fonts }).catch(fail)
  refreshFonts()
  if (window.desktopCli) return
  window.addEventListener('focus', refreshFonts)

  ui.editor.autosave = mxSettings.getAutosave()
  ui.editor.addListener('autosaveChanged', () => {
    mxSettings.setAutosave(ui.editor.autosave)
    mxSettings.save()
  })

  // After loading the bundle, show Automatic for an empty preference.
  window.mxLanguage = localStorage.getItem('desktop.language') || ''
  const setLanguage = ui.setAndPersistLanguage.bind(ui)
  ui.setAndPersistLanguage = value => {
    const language = value || window.systemDiagramLanguage()
    setLanguage(language)
    if (mxSettings.getLanguage() === language) {
      window.mxLanguage = value || ''
      localStorage.setItem('desktop.language', window.mxLanguage)
    }
  }

  const graph = ui.editor.graph
  const spellEnabled = () => localStorage.getItem('desktop.spellCheck') !== '0'
  const updateSpellCheck = () => {
    if (graph.cellEditor.textarea) graph.cellEditor.textarea.spellcheck = spellEnabled()
  }
  graph.addListener(mxEvent.EDITING_STARTED, updateSpellCheck)
  const spell = ui.actions.addAction('spellCheck', () => {
    localStorage.setItem('desktop.spellCheck', spellEnabled() ? '0' : '1')
    updateSpellCheck()
  })
  spell.setToggleAction(true)
  spell.setSelectedCallback(spellEnabled)
  const extras = ui.menus.get('extras')
  const populate = extras.funct
  extras.funct = function(menu, parent) {
    populate.apply(this, arguments)
    ui.menus.addMenuItem(menu, 'spellCheck', parent)
  }

  // Use draw.io's shared resize box for large selections. Recreating individual
  // sizers on zoom and undo dominates WebKit redraw time. Honor explicit settings.
  const sharedHandles = graph.isMultiSelectionHandlesEnabled.bind(graph)
  graph.isMultiSelectionHandlesEnabled = () => sharedHandles() ||
    (Editor.featureConfig?.multiSelectionHandles == null && graph.getSelectionCount() >= 20)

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
  const job = window.launchTransform
  if (job?.layout || job?.normalize) {
    const apply = () => {
      ui.editor.removeListener(apply)
      window.transformDiagram(ui,job).catch(fail)
    }
    ui.editor.addListener('fileLoaded', apply)
  }
}
