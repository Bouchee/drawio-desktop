import {cpSync, readFileSync, writeFileSync, rmSync} from 'node:fs'
import assert from 'node:assert/strict'
const source = 'drawio/src/main/webapp'
assert.equal(readFileSync('drawio/VERSION','utf8').trim(), '32.8.0')
const out = process.argv[2] === '--smoke' ? 'src-tauri/target/smoke-web' : 'dist'
rmSync(out,{recursive:true,force:true})
cpSync(source,out,{recursive:true,filter:p=>!['WEB-INF','META-INF'].includes(p.split('/').pop())})
cpSync('src/desktop.js',out+'/desktop.js')
function replace(path, before, after) {
  const text = readFileSync(path,'utf8')
  assert(text.includes(before),path)
  writeFileSync(path,text.replace(before,after))
}
replace(out+'/index.html','<script src="js/bootstrap.js">',`<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'">
<script src="desktop.js"></script><script src="js/bootstrap.js">`)
replace(out+'/js/bootstrap.js','App.main();','App.main(window.desktopReady);')
