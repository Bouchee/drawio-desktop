import assert from 'node:assert/strict'
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs'
import {join} from 'node:path'

const [, , dir = 'dist', app] = process.argv
const index = readFileSync(join(dir, 'index.html'),'utf8')
const bootstrap = readFileSync(join(dir, 'js/bootstrap.js'),'utf8')
assert.match(bootstrap, /App\.main\(window\.desktopReady\)/)
assert.doesNotMatch(bootstrap, /ElectronApp\.js|DesktopLibrary\.js/)
const required = ['js/app.min.js', 'js/extensions.min.js', 'js/stencils.min.js',
  'math4/es5/drawio-mathjax.min.js', 'resources/dia_zh.txt', 'desktop.js']
if (process.env.DRAWIO_FUSION_APP) {
  required.push('js/fusion.min.js','styles/fusion.min.css')
  assert(bootstrap.includes("if (!window.desktopCli) urlParams['ui'] = 'fusion'"))
}
const excluded = ['js/diagramly/ElectronApp.js', 'js/diagramly/DesktopLibrary.js',
  'js/integrate.min.js', 'js/grapheditor/Editor.js', 'mxgraph/src/mxClient.js']
for (const name of ['menu.js','export.js','import.js','drafts.js','cli.js','mac.js','library.js','sync.js']) {
  required.push(name)
  if (name === 'export.js') required.push('pdf-lib.min.js','pdf-lib.LICENSE.md')
  const pos = index.indexOf('src="'+name+'"')
  assert(pos >= 0 && pos < index.indexOf('src="desktop.js"'), name)
}
for (const name of required) assert(statSync(join(dir,name)).size > 0, name)
for (const name of excluded) assert(!existsSync(join(dir,name)), name)
for (const name of (app ? [dir, app] : [dir])) {
  const files = readdirSync(name, {recursive:true})
  assert(!files.some(file => /electron|\.asar$/i.test(file)), name)
  console.log(name, files.length, 'entries')
}
if (app) {
  const binary = readFileSync(join(app,'Contents/MacOS/drawio-tauri'))
  for (const name of required) assert(binary.includes('/'+name), name)
  for (const name of excluded) assert(!binary.includes(name), name)
  assert(!binary.includes('Electron Framework'))
}
console.log('PASS desktop assets')
