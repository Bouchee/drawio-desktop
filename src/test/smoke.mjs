import {mkdtempSync,writeFileSync,readFileSync,appendFileSync,rmSync} from 'node:fs'
import {spawn,spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
const dir = mkdtempSync(resolve('src-tauri/target/tauri-test-'))
try {
  const file = dir+'/回读.drawio'
  writeFileSync(file,'<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>')
  const web = resolve('src-tauri/target/smoke-web')
  appendFileSync(web+'/desktop.js', '\n;('+test.toString()+')()')
  const env = {...process.env, TAURI_CONFIG:JSON.stringify({build:{frontendDist:web}})}
  const build = spawnSync('cargo',['build','--profile','smoke','--manifest-path','src-tauri/Cargo.toml'],{env,stdio:'inherit'})
  assert.equal(build.status,0)
  for (const stage of ['blank','written','first-save','reopened']) {
    const run = spawnSync('src-tauri/target/smoke/drawio-tauri',stage==='blank'?[]:[file],{encoding:'utf8',timeout:15000})
    console.log(run.stderr)
    assert.equal(run.status,0)
    assert.match(run.stderr,new RegExp('PASS '+stage))
    assert.match(readFileSync(file,'utf8'),/mxfile|mxGraphModel/)
  }
  const before = readFileSync(dir+'/.回读.drawio.bkp')
  assert.match(readFileSync(dir+'/.回读.drawio.bkp','utf8'), /mxfile|mxGraphModel/)
  writeFileSync(file,'<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>'+[2,3,4].map(id=>'<mxCell id="'+id+'" vertex="1" parent="1" value="Tauri 中文"><mxGeometry width="80" height="20" as="geometry"/></mxCell>').join('')+'</root></mxGraphModel>')
  const child = spawn('src-tauri/target/smoke/drawio-tauri',[file],{timeout:15000})
  let log = ''
  child.stderr.on('data', chunk => {
    log += chunk
    if (chunk.toString().includes('WATCH ready')) writeFileSync(file,'external')
  })
  assert.equal(await new Promise(resolve=>child.on('exit',resolve)),0,log)
  assert.match(log,/PASS external/)
  assert.equal(readFileSync(file,'utf8'),'external')
  assert.deepEqual(readFileSync(dir+'/.回读.drawio.bkp'),before)
  console.log('PASS external')
} finally {rmSync(dir,{recursive:true,force:true})}

function test() {
  const ready=window.desktopReady
  window.desktopReady=ui=>{
    ready(ui)
    const invoke=window.__TAURI__.core.invoke
    setTimeout(async()=>{
      const f=ui.getCurrentFile()

      if(f && !f.fileHandle) {
        let called = false
        window.showSaveFilePicker = async () => {
          called = true
          throw new DOMException('Cancelled','AbortError')
        }
        ui.editor.graph.insertVertex(ui.editor.graph.getDefaultParent(),null,'unsaved',0,0,100,50)
        ui.saveFile(false)
        await new Promise(resolve => setTimeout(resolve,200))
        if(called && f.isModified() && !f.fileHandle) await invoke('report',{message:'PASS blank'})
        await invoke('close_editor')
        return
      }
      if(f?.fileHandle?.name!=='回读.drawio') return
      const g=ui.editor.graph
      if(g.getChildVertices(g.getDefaultParent()).some(c=>c.value==='Tauri 中文')) {
        if(g.getChildVertices(g.getDefaultParent()).length===2) {
          await invoke('report',{message:'PASS reopened'})
        } else if(g.getChildVertices(g.getDefaultParent()).length===3) {
          ui.showError = async title => {
            if (!title.includes('磁盘')) return
            try { await invoke('write_document',{id:f.fileHandle.id,data:btoa('stale')}) }
            catch (e) { if(String(e).includes('changed')) await invoke('report',{message:'PASS external'}) }
            await invoke('close_editor')
          }
          await invoke('report',{message:'WATCH ready'})
          return
        } else {
          const destination=f.fileHandle
          f.fileHandle=null
          f.mode=null
          ui.setMode(null)
          window.showSaveFilePicker=async()=>destination
          g.insertVertex(g.getDefaultParent(),null,'first save',40,160,140,70)
          await new Promise(resolve=>ui.saveFile(false,resolve))
          if(!f.isModified()) await invoke('report',{message:'PASS first-save'})
        }
      } else {
        g.insertVertex(g.getDefaultParent(),null,'Tauri 中文',40,40,140,70)
        await new Promise(resolve=>ui.saveFile(false,resolve))
        await invoke('report',{message:'PASS written'})
      }
      await invoke('close_editor')
    },2000)
  }
}
