(() => {
  const invoke = window.__TAURI__.core.invoke
  const report = error => invoke('report', {message: String(error)})
  window.addEventListener('error', e => report(e.message))
  window.addEventListener('unhandledrejection', e => report(e.reason))
  function handle(entry) {
    if (!entry) throw new DOMException('Cancelled', 'AbortError')
    const {id, name} = entry
    return {
      kind: 'file', name, id,
      async queryPermission() { return 'granted' },
      async isSameEntry(other) { return other.id === id },
      async getFile() {
        const {data, modified} = await invoke('read_document', {id})
        return new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], name,
          {lastModified: modified, type: /\.png$/i.test(name) ? 'image/png' : /\.svg$/i.test(name) ? 'image/svg+xml' : /\.pdf$/i.test(name) ? 'application/pdf' : ''})
      },
      async createWritable() {
        let data
        return {
          async write(value) {
            const reader = new FileReader()
            data = await new Promise((resolve,reject) => {
              reader.onload = () => resolve(reader.result.split(',')[1])
              reader.onerror = () => reject(reader.error)
              reader.readAsDataURL(new Blob([value]))
            })
          },
          async close() { await invoke('write_document', {id, data}) },
          async abort() { data = undefined }
        }
      }
    }
  }
  window.showOpenFilePicker = async () => [handle(await invoke('pick',{name:null}))]
  window.showSaveFilePicker = async ({suggestedName} = {}) =>
    handle(await invoke('pick',{name:suggestedName || 'Diagram.drawio'}))
  window.desktopReady = ui => {
    report('ready ' + EditorUi.VERSION + ' native=' + EditorUi.nativeFileSupport)
    const syncTitle = () => invoke('set_title',{title: document.title})
    new MutationObserver(syncTitle).observe(document.querySelector('title'), {childList:true, subtree:true})
    syncTitle()
    let draftFile, lastXml, pending = Promise.resolve()
    function checkpoint(data) {
      pending = pending.catch(report).then(() => invoke('snapshot',{data}))
      return pending
    }
    let draftError = false
    setInterval(async () => {
      const file = ui.getCurrentFile()
      if (closing || !file || file.savingFile) return
      try {
        if (!file.isModified()) {
          if (draftFile === file && file.fileHandle && lastXml) {
            await checkpoint(null)
            lastXml = null
          }
          return
        }
        const xml = ui.getFileData(true)
        if (xml === lastXml) return
        await checkpoint({title:file.getTitle() || 'Diagram.drawio',xml})
        draftFile = file
        lastXml = xml
        draftError = false
      } catch (e) {
        if (!draftError) ui.showError('无法保存恢复草稿', String(e), '知道了')
        draftError = true
      }
    }, 2000)
    const saveFile = ui.saveFile.bind(ui)
    ui.saveFile = (forceDialog, success) => {
      const file = ui.getCurrentFile()
      const done = async () => {
        if (file === ui.getCurrentFile() && !file.isModified()) {
          lastXml = null
          await checkpoint(null)
        }
        success?.()
      }
      if (!(file instanceof LocalFile) || file.fileHandle) return saveFile(forceDialog, done)
      const name = file.getTitle() || ui.defaultFilename
      ui.showSaveFilePicker((fileHandle, desc) => {
        if (ui.getCurrentFile() !== file) return
        Object.assign(file, {fileHandle, desc, title: desc.name, mode: App.MODE_DEVICE})
        ui.setMode(App.MODE_DEVICE)
        saveFile(false, done)
      }, null, ui.createFileSystemOptions(/\.\w+$/.test(name) ? name : name + ".drawio"))
    }
    ui.saveLocalFile = async (data, filename, mime, encoded) => {
      try {
        const file = await window.showSaveFilePicker({suggestedName:filename})
        const writer = await file.createWritable()
        await writer.write(encoded ? ui.base64ToBlob(data,mime) : data)
        await writer.close()
        return true
      } catch (e) {
        if (e.name !== 'AbortError') ui.handleError({message:String(e)})
        return false
      }
    }
    window.desktopOpen = entry => ui.loadFileSystemEntry(handle(entry))
    let warned
    setInterval(async () => {
      const file = ui.getCurrentFile()
      const id = file?.fileHandle?.id
      if (id == null || file.savingFile || warned === id) return
      try {
        if (!await invoke('changed', {id})) return
      } catch (error) { report(error) }
      if (ui.getCurrentFile()?.fileHandle?.id === id && warned !== id) {
        warned = id
        ui.showError('磁盘文件已更改或不可用', '请另存为副本，避免覆盖外部修改。', '知道了')
      }
    }, 1500)
    let closing = false
    window.desktopClose = async () => {
      if (closing) return
      closing = true
      try {
        ui.editor.graph.stopEditing(false)
        const file = ui.getCurrentFile()
        if (file?.savingFile) return
        if (file?.isModified()) {
          // An outstanding autosave must not commit changes while the user considers Discard.
          const resume = file.autosaveThread != null
          file.clearAutosave()
          let choice
          try {
            const title = file.getTitle() || 'Diagram.drawio'
            await checkpoint({title,xml:ui.getFileData(true)})
            choice = await invoke('close_choice',{title})
          } finally {
            if (resume && choice !== 'save' && choice !== 'discard' &&
                file === ui.getCurrentFile() && file.isModified()) file.fileChanged(false)
          }
          if (file !== ui.getCurrentFile()) return
          if (choice === 'save') {
            ui.saveFile(false, () => {
              if (file === ui.getCurrentFile() && !file.isModified()) invoke('close_editor')
            })
            return
          }
          if (choice !== 'discard') return
        }
        await checkpoint(null)
        await invoke('close_editor')
      } catch (e) { ui.handleError({message:String(e)}) }
      finally { closing = false }
    }
    window.installExports(ui)
    window.installMenu(ui)
    invoke('ready').then(([entry, draft]) => {
      if (entry) window.desktopOpen(entry)
      if (draft) {
        const file = new LocalFile(ui,draft.xml,'恢复 - '+draft.title,true)
        ui.fileLoaded(file)
        if (ui.fileLoadedError || ui.getCurrentFile() !== file) {
          return invoke('snapshot',{data:null, preserve:true})
        }
        file.setModified(true)
        draftFile = file
        lastXml = draft.xml
      }
      setTimeout(() => {
        const graph = ui.editor.graph
        const cells = graph.getChildVertices(graph.getDefaultParent())
        report(JSON.stringify({
          version: EditorUi.VERSION,
          canvas: [graph.container.clientWidth,graph.container.clientHeight],
          vertices: cells.length,
          rendered: cells.filter(c => graph.view.getState(c)?.shape?.node?.isConnected).length,
          local: !!ui.getCurrentFile()?.fileHandle
        }))
      }, 2000)
    }).catch(error => ui.showError('无法恢复草稿，原文件已保留', String(error), '知道了'))
  }
})()
