window.installExports = ui => {
  const invoke = window.__TAURI__.core.invoke
  const fail = error => ui.handleError({message: error?.message || String(error)})
  invoke('local_fonts').then(fonts => { Editor.localFonts = fonts }).catch(fail)

  // CoreGraphics can map a shared PingFang glyph to a Kangxi radical instead of the
  // source character (e.g. 文 → ⽂). Correct only unambiguous single-code mappings.
  function restoreSearchText(pdf, svg) {
    const key = PDFLib.PDFName.of('ToUnicode')
    for (const [, obj] of pdf.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFLib.PDFDict) || !obj.has(key)) continue
      const stream = obj.lookup(key)
      if (!(stream instanceof PDFLib.PDFRawStream)) continue
      const data = PDFLib.decodePDFRawStream(stream).decode()
      const cmap = new TextDecoder().decode(data)
      const fixed = cmap.replace(/<([\da-f]+)><\1><(2f[\da-f]{2})>/gi, (mapping, code, hex) => {
        const radical = String.fromCharCode(parseInt(hex, 16))
        const text = radical.normalize('NFKC')
        return text !== radical && !svg.includes(radical) && svg.includes(text)
          ? '<' + code + '><' + code + '><' + text.charCodeAt(0).toString(16) + '>' : mapping
      })
      if (fixed !== cmap) obj.set(key, pdf.context.register(pdf.context.flateStream(fixed)))
    }
  }

  async function encodePdf(sheets, xml) {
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
    for (const {svg, width, height, transparent, factor} of sheets) {
      const bytes = await invoke('capture_pdf', {svg, width, height, transparent})
      const source = await PDFLib.PDFDocument.load(bytes)
      restoreSearchText(source, svg)
      const [page] = await pdf.copyPages(source, [0])
      // Draw.io uses 100 drawing units per inch. PDF uses 72 points.
      page.scale(factor * 0.72, factor * 0.72)
      pdf.addPage(page)
    }
    // Draw.io reads the encoded subject from a PDF 1.7 object stream.
    return pdf.save({useObjectStreams: true})
  }

  async function render(graph, title, options) {
    const {crop, scale = 1, border = 0, transparent = false, theme = 'light'} = options
    if (graph.hasPendingOutlines()) await new Promise(resolve => graph.waitForOutlines(resolve, 10000))
    const background = transparent ? null : graph.background && graph.background !== 'none'
      ? graph.background : theme === 'dark' ? '#121212' : '#ffffff'
    const root = graph.getSvg(background, 1, crop ? border : 0, false, null, true,
      null, null, null, graph.shadowVisible, null, theme, crop ? 'diagram' : 'page')
    if (graph.mathEnabled) ui.editor.addMathCss(root)
    await new Promise(resolve => ui.editor.convertImages(root, resolve))
    const width = crop ? parseInt(root.getAttribute('width')) : Math.round(graph.pageFormat.width * graph.pageScale)
    const height = crop ? parseInt(root.getAttribute('height')) : Math.round(graph.pageFormat.height * graph.pageScale)
    const bounds = graph.view.getBackgroundPageBounds()
    const cols = crop ? 1 : Math.round(bounds.width / graph.view.scale / width)
    const rows = crop ? 1 : Math.round(bounds.height / graph.view.scale / height)
    const factor = options.width || options.height
      ? Math.min(options.width ? options.width / width : Infinity, options.height ? options.height / height : Infinity)
      : scale
    if (!Number.isFinite(factor) || factor <= 0 || !(width > 0 && height > 0) ||
        cols < 1 || rows < 1 || cols * rows > 500) throw new Error(mxResources.get('drawingTooLarge'))
    const sheets = []
    root.setAttribute('width', width)
    root.setAttribute('height', height)
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        root.setAttribute('viewBox', [x * width, y * height, width, height].join(' '))
        sheets.push({title, svg:mxUtils.getXml(root), width, height, factor, transparent})
      }
    }
    return sheets
  }

  // Freeze XML before asynchronous rendering so editing during autosave can't mix revisions.
  async function prepare(options) {
    let xml = options.xml || ui.getFileData(true)
    const node = mxUtils.parseXml(xml).documentElement
    const tabs = ui.getPagesForNode(node)
    const {from = 1, to = tabs.length} = options
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || from > to || to > tabs.length) {
      throw new Error(mxResources.get('pages') + ': 1–' + tabs.length)
    }
    if (from !== 1 || to !== tabs.length) {
      tabs.forEach((tab, index) => {
        if (index < from - 1 || index >= to) tab.node.remove()
      })
      node.removeAttribute('pages')
      xml = mxUtils.getXml(node)
    }
    const sheets = []
    for (let i = from - 1; i < to; i++) {
      const tab = tabs[i]
      ui.updatePageRoot(tab)
      if (tab.viewState?.mathEnabled) await new Promise(resolve => Editor.loadMath(resolve))
      const graph = ui.createPageGraph(tab, i)
      try {
        sheets.push(...await render(graph, tab.getName(), options))
      } finally {
        graph.container.remove()
      }
    }
    return {sheets, xml}
  }

  ui.desktopPdf = async (options = {}) => {
    const {sheets, xml} = await prepare(options)
    return encodePdf(sheets, options.embed ? xml : null)
  }

  async function preview(pdf) {
    ui.editor.graph.stopEditing(false)
    const xml = ui.getFileData(true)
    const name = ui.getBaseFilename(true)
    const panel = document.createElement('div')
    panel.className = 'desktop-preview'
    const pages = document.createElement('div')
    pages.style.cssText = 'height:50vh;overflow:auto;background:#80808022;text-align:center'
    const print = document.createElement('div')
    print.id = 'desktop-print'
    const css = document.createElement('style')
    css.textContent = `
      #desktop-print { display:none }
      .desktop-preview figure { margin:12px }
      .desktop-preview img { max-width:100%;max-height:43vh;box-shadow:0 1px 6px #0003 }
      .desktop-preview figcaption { margin:6px }
      .desktop-preview input[type=number] { width:60px;margin:0 8px }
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
    const controls = document.createElement('div')
    controls.style.marginBottom = '12px'
    const count = ui.pages?.length || 1
    function pageNumber(value, title) {
      const field = document.createElement('input')
      field.type = 'number'
      field.required = true
      field.min = 1
      field.max = count
      field.value = value
      field.setAttribute('aria-label', title)
      return field
    }
    const from = pageNumber(1, mxResources.get('pages'))
    const to = pageNumber(count, mxResources.get('to'))
    const crop = document.createElement('input')
    crop.type = 'checkbox'
    const cropLabel = document.createElement('label')
    cropLabel.append(crop, mxResources.get('crop'))
    controls.append(mxResources.get('pages'), from, '–', to, cropLabel)
    let output, revision = 0
    const submit = mxUtils.button(pdf ? mxResources.get('export') + ' PDF' : mxResources.get('print'), async () => {
      if (submit.disabled || !output) return
      submit.disabled = true
      for (const field of [from, to, crop, copy]) field.disabled = true
      try {
        if (pdf) {
          const bytes = await encodePdf(output.sheets, copy.checked ? output.xml : null)
          if (!panel.isConnected) return
          const saved = await ui.saveLocalFile(bytes, name + (copy.checked ? '.drawio.pdf' : '.pdf'), 'application/pdf', false)
          if (saved && panel.isConnected) ui.hideDialog()
        } else {
          await invoke('print_preview')
        }
      } catch (e) { fail(e) }
      finally {
        submit.disabled = false
        for (const field of [from, to, crop, copy]) field.disabled = false
      }
    })
    submit.className = 'geBtn gePrimaryBtn'
    if (pdf) buttons.append(label)
    buttons.append(cancel, submit)
    panel.append(css, controls, pages, buttons)
    ui.showDialog(panel, Math.min(680, innerWidth - 80), Math.round(innerHeight * 0.5) + 116,
      true, true, () => print.remove())
    document.body.append(print)
    async function refresh() {
      const current = ++revision
      submit.disabled = true
      output = null
      pages.textContent = mxResources.get('exporting')
      print.replaceChildren()
      try {
        const result = await prepare({xml, from:from.valueAsNumber, to:to.valueAsNumber, crop:crop.checked})
        if (current !== revision || !panel.isConnected) return
        pages.textContent = ''
        const images = result.sheets.map(({svg, title}, index) => {
          const image = new Image()
          image.alt = title
          image.src = Editor.createSvgDataUri(svg)
          const figure = document.createElement('figure')
          const caption = document.createElement('figcaption')
          caption.textContent = title + ' · ' + (index + 1) + ' / ' + result.sheets.length
          figure.append(image, caption)
          pages.append(figure)
          const printable = image.cloneNode()
          print.append(printable)
          return printable.decode()
        })
        await Promise.all(images)
        if (current !== revision || !panel.isConnected) return
        output = result
        submit.disabled = false
      } catch (e) {
        if (current === revision) pages.textContent = e.message || String(e)
      }
    }
    controls.oninput = refresh
    await refresh()
  }

  ui.actions.get('exportPdf').funct = () => preview(true).catch(fail)
  ui.actions.get('print').funct = () => preview(false).catch(fail)
}
