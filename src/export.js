window.installExports = ui => {
  const invoke = window.__TAURI__.core.invoke
  const fail = error => ui.handleError({message: error?.message || String(error)})
  invoke('local_fonts').then(fonts => { Editor.localFonts = fonts }).catch(fail)

  async function savePdf(sheets, xml, name) {
    if (!window.PDFLib) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script')
        script.onload = resolve
        script.onerror = () => reject(new Error('pdf-lib.min.js'))
        script.src = 'pdf-lib.min.js'
        document.head.appendChild(script)
      })
    }
    const pdf = await PDFLib.PDFDocument.create()
    if (xml) pdf.setSubject(encodeURIComponent(xml).replaceAll('(', '%28').replaceAll(')', '%29'))
    for (const {image, width, height} of sheets) {
      const png = await pdf.embedPng(image.src)
      pdf.addPage([width, height]).drawImage(png, {width, height})
    }
    // Draw.io reads the encoded subject from a PDF 1.7 object stream.
    const bytes = await pdf.save({useObjectStreams: true})
    return ui.saveLocalFile(bytes, name + (xml ? '.drawio.pdf' : '.pdf'), 'application/pdf', false)
  }

  async function render(graph, title) {
    const bounds = graph.view.getBackgroundPageBounds()
    const width = graph.pageFormat.width * graph.pageScale
    const height = graph.pageFormat.height * graph.pageScale
    const cols = Math.round(bounds.width / graph.view.scale / width)
    const rows = Math.round(bounds.height / graph.view.scale / height)
    // Draw.io uses 100 units per inch. Limit memory when a sheet spans multiple pages.
    const scale = Math.min(2, Math.sqrt(16000000 / (cols * rows * width * height)))
    if (!(scale > 0) || cols < 1 || rows < 1 || cols * rows > 500) {
      throw new Error(mxResources.get('drawingTooLarge'))
    }
    const canvas = await new Promise((resolve, reject) => {
      ui.editor.exportToCanvas(resolve, null, {}, '#ffffff', reject, false, true, scale,
        false, graph.shadowVisible, null, graph, 0, true, false, 'light', 'page')
    })
    const tile = document.createElement('canvas')
    tile.width = Math.round(canvas.width / cols)
    tile.height = Math.round(canvas.height / rows)
    const sheets = []
    try {
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const w = canvas.width / cols
          const h = canvas.height / rows
          tile.getContext('2d').drawImage(canvas, x*w, y*h, w, h, 0, 0, tile.width, tile.height)
          const image = new Image()
          image.alt = title
          image.src = tile.toDataURL('image/png')
          await image.decode()
          sheets.push({image, width: width * 0.72, height: height * 0.72})
        }
      }
    } finally {
      canvas.width = tile.width = 0
    }
    return sheets
  }

  async function preview(pdf) {
    const graph = ui.editor.graph
    graph.stopEditing(false)
    const xml = pdf ? ui.getFileData(true) : null
    const name = ui.getBaseFilename(true)
    const panel = document.createElement('div')
    panel.className = 'desktop-preview'
    const pages = document.createElement('div')
    pages.style.cssText = 'height:55vh;overflow:auto;background:#80808022;text-align:center'
    pages.textContent = mxResources.get('exporting')
    const print = document.createElement('div')
    print.id = 'desktop-print'
    const css = document.createElement('style')
    css.textContent = `
      #desktop-print { display:none }
      .desktop-preview figure { margin:12px }
      .desktop-preview img { max-width:100%;max-height:48vh;box-shadow:0 1px 6px #0003 }
      .desktop-preview figcaption { margin:6px }
      @media print {
        html, body { height:auto!important;overflow:visible!important;margin:0!important }
        body > :not(#desktop-print) { display:none!important }
        #desktop-print { display:block }
        #desktop-print img { display:block;width:100%;height:99vh;object-fit:contain;page-break-after:always }
        #desktop-print img:last-child { page-break-after:auto }
      }`
    const label = document.createElement('label')
    const copy = document.createElement('input')
    copy.type = 'checkbox'
    label.append(copy, mxResources.get('includeCopyOfMyDiagram'))
    const buttons = document.createElement('div')
    buttons.style.cssText = 'text-align:right;margin-top:12px'
    const cancel = mxUtils.button(mxResources.get('cancel'), () => ui.hideDialog())
    cancel.className = 'geBtn'
    const sheets = []
    const submit = mxUtils.button(pdf ? mxResources.get('export') + ' PDF' : mxResources.get('print'), async () => {
      submit.disabled = true
      try {
        if (pdf) {
          const saved = await savePdf(sheets, copy.checked ? xml : null, name)
          if (saved && panel.isConnected) ui.hideDialog()
        } else {
          await invoke('print_preview')
        }
      } catch (e) { fail(e) }
      finally { submit.disabled = false }
    })
    submit.className = 'geBtn gePrimaryBtn'
    submit.disabled = true
    if (pdf) buttons.append(label)
    buttons.append(cancel, submit)
    panel.append(css, pages, buttons)
    ui.showDialog(panel, Math.min(680, innerWidth - 80), Math.round(innerHeight * 0.55) + 70,
      true, true, () => print.remove())
    document.body.append(print)
    try {
      const tabs = ui.pages?.length ? ui.pages : [ui.currentPage]
      await new Promise(resolve => ui.prepareOtherPages(resolve))
      if (graph.mathEnabled) await new Promise(resolve => Editor.loadMath(resolve))
      for (const [i, tab] of tabs.entries()) {
        if (!panel.isConnected) return
        const current = tab === ui.currentPage
        const page = current ? graph : ui.createPageGraph(tab, i)
        try {
          sheets.push(...await render(page, tab?.getName() || name))
        } finally {
          if (!current) page.container.remove()
        }
      }
      if (!panel.isConnected) return
      pages.textContent = ''
      sheets.forEach(({image}, index) => {
        const figure = document.createElement('figure')
        const caption = document.createElement('figcaption')
        caption.textContent = image.alt + ' · ' + (index + 1) + ' / ' + sheets.length
        figure.append(image, caption)
        pages.append(figure)
        print.append(image.cloneNode())
      })
      submit.disabled = false
    } catch (e) {
      if (panel.isConnected) {
        ui.hideDialog()
        fail(e)
      }
    }
  }

  ui.actions.get('exportPdf').funct = () => preview(true).catch(fail)
  ui.actions.get('print').funct = () => preview(false).catch(fail)
}
