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
