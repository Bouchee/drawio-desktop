window.diagramImport = {
  foreign: name => EditorUi.isVisioFilename(name) || /\.(mmd|mermaid)$/i.test(name),

  pdf(url) {
    const xml = Editor.extractGraphModelFromPdf(url)
    if (!xml) throw Error('该 PDF 未包含可编辑的 draw.io 图纸')
    return xml
  },

  async convert(ui, file, name, mermaidImage = false) {
    if (/\.(vdx|vsx)$/i.test(name)) throw Error('离线导入不支持 Visio 2003 XML，请先转换为 VSDX')
    if (EditorUi.isVisioFilename(name)) {
      return new Promise((resolve,reject) => ui.importVisio(file,resolve,reject,name))
    }
    const text = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
    const model = await new Promise((resolve,reject) => {
      if (mermaidImage) ui.parseMermaidImage(text,resolve,reject)
      else ui.parseMermaidDiagram(text,null,resolve,reject)
    })
    return ui.createMermaidPageXml(model)
  },

  model(xml, name) {
    const node = xml && Editor.extractGraphModel(mxUtils.parseXml(xml).documentElement,true)
    if (!node) throw Error('无法导入 ' + name)
    return node
  }
}

window.installUrlImport = (ui,asUrl) => {
  const invoke = window.__TAURI__.core.invoke
  async function load(mode, input) {
    const current = ui.getCurrentFile()
    try {
      const url = new URL(input)
      const bytes = await invoke('download_diagram',{url:url.href})
      if (ui.getCurrentFile() !== current) throw Error(mxResources.get('fileChanged'))
      const name = decodeURIComponent(url.pathname.split('/').pop() || 'Diagram.drawio')
      const type = /\.png$/i.test(name) ? 'image/png' : /\.svg$/i.test(name) ? 'image/svg+xml' : 'text/xml'
      const file = new File([bytes],name,{type})
      if (mode === 'importFrom') return ui.importFiles([file],null,null,ui.maxImageSize)
      if (mode === 'openLibraryFrom') {
        const xml = await file.text()
        const node = mxUtils.parseXml(xml).documentElement
        if (node.nodeName !== 'mxlibrary' || !Array.isArray(JSON.parse(mxUtils.getTextContent(node)))) {
          throw Error(mxResources.get('notALibraryFile'))
        }
        ui.loadLibrary(new UrlLibrary(ui,xml,url.href))
        ui.showSidebar()
        return
      }
      if (window.diagramImport.foreign(name)) return ui.openFileHandle(null,name,file,true)
      let xml
      if (type === 'image/png' || /\.pdf$/i.test(name)) {
        const data = await asUrl(new Blob([bytes],{type:type === 'image/png' ? type : 'application/pdf'}))
        xml = type === 'image/png' ? ui.extractGraphModelFromPng(data) : window.diagramImport.pdf(data)
      } else xml = await file.text()
      const model = window.diagramImport.model(xml,name)
      ui.openLocalFile(mxUtils.getXml(model),name,true)
    } catch (error) {
      if (error !== 'AbortError') ui.handleError({message:String(error?.message || error)})
    }
  }
  for (const mode of ['openFrom','importFrom','openLibraryFrom']) {
    const prompt = () => {
      const dialog = new FilenameDialog(ui,'',mxResources.get(mode === 'importFrom' ? 'import' : 'open'),
        url => load(mode,url),mxResources.get('url'))
      ui.showDialog(dialog.container,360,80,true,true)
      dialog.init()
    }
    ui.actions.addAction(mode+'Url',prompt)
    const menu = ui.menus.get(mode)
    const populate = menu.funct
    menu.funct = function(popup,parent) {
      populate.apply(this,arguments)
      popup.addSeparator(parent)
      popup.addItem(mxResources.get('url')+'...',null,prompt,parent)
    }
  }
}
