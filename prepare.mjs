import {existsSync, cpSync, readFileSync, writeFileSync, rmSync} from 'node:fs'
import {relative, resolve} from 'node:path'
import assert from 'node:assert/strict'
import {copyFusion} from './fusion.mjs'
const source = 'drawio/src/main/webapp'
const version = readFileSync('drawio/VERSION','utf8').trim()
assert.equal(version,'32.8.8')
const app = process.env.DRAWIO_FUSION_APP || [
  resolve('../Applications/draw.io.app'), '/Applications/draw.io.app'
].find(existsSync)
assert(app && existsSync(app), `Fusion requires official draw.io ${version}. Set DRAWIO_FUSION_APP to draw.io.app`)
const out = process.argv[2] === '--smoke' ? 'src-tauri/target/smoke-web' : 'dist'
// The offline app uses the compiled editor, not the dev loaders or embedded integrations.
const excluded = new Set([
  'WEB-INF', 'META-INF', 'js/diagramly', 'js/grapheditor', 'mxgraph/src',
  'js/integrate.min.js', 'js/viewer.min.js', 'js/embed.dev.js',
  'service-worker.js', 'service-worker.js.map', 'workbox-05b6c01b.js', 'workbox-05b6c01b.js.map',
  'export3.html', 'js/export-init.js', 'js/export.js', 'export-fonts.css'
])
rmSync(out,{recursive:true,force:true})
cpSync(source,out,{recursive:true,filter:p=>!excluded.has(relative(source,p))})
copyFusion(app,out,version)
const scripts = ['mac.js','menu.js','export.js','import.js','drafts.js','cli.js','sync.js','library.js','desktop.js']
for (const name of scripts) cpSync('src/'+name, out+'/'+name)
const pdf = 'node_modules/@cantoo/pdf-lib'
cpSync(pdf+'/dist/pdf-lib.min.js',out+'/pdf-lib.min.js')
cpSync(pdf+'/LICENSE.md',out+'/pdf-lib.LICENSE.md')
function replace(path, before, after) {
  const text = readFileSync(path,'utf8')
  assert.match(text,before,path)
  writeFileSync(path,text.replace(before,after))
}
replace(out+'/index.html',/<script src="js\/bootstrap\.js">/,`<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost data: blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'">
${scripts.map(name => `<script src="${name}"></script>`).join('\n')}
<script src="js/bootstrap.js">`)
const bootstrap = out+'/js/bootstrap.js'
// Keep browser document storage off. Enable local configuration, preferences and the
// local scratchpad. Assert the upstream guards still exist after upgrades.
const editor = out+'/js/app.min.js'
const allowDesktop = '(isLocalStorage||!window.desktopCli)'
// Enable both the configuration dialog and its startup reader.
replace(editor,/isLocalStorage(?=&&\s*null!=localStorage&&"1"!=urlParams\.embed\?\w+\.actions\.addAction\("configuration\.\.\.")/,allowDesktop)
replace(editor,/isLocalStorage(?=&&\s*null!=localStorage&&"1"!=urlParams\.embed\)\{var \w+=localStorage\.getItem\(Editor\.configurationKey\))/,allowDesktop)
replace(editor,/isLocalStorage(?=\)\{\w+\.updateOfflineLanguages\(\))/,allowDesktop)
replace(editor,/isLocalStorage(?=&&\s*"undefined"!==typeof JSON\)try\{delete mxSettings\.settings\.isNew)/,allowDesktop)
replace(editor,/isLocalStorage(?=&&\s*"undefined"!==typeof JSON&&mxSettings\.parse)/,allowDesktop)
replace(editor,/isLocalStorage(?=&&localStorage\.removeItem\(mxSettings\.key\))/,allowDesktop)
replace(editor,/isLocalStorage(?=\|\|mxClient\.IS_CHROMEAPP\)[^;]{0,65}"scratchpad")/g,allowDesktop)
replace(editor,/isLocalStorage(?=\|\|mxClient\.IS_CHROMEAPP\)&&window\.setTimeout\(mxUtils\.bind\(this,\s*function\(\)\{try\{var \w+=decodeURIComponent)/,allowDesktop)
replace(bootstrap,/App\.main\(\);/,'if(window.cliProfile) window.cliProfile.app=Date.now(); App.main(window.desktopReady);')
replace(bootstrap,/var mxIsElectron = [^;]+;/,`var mxIsElectron = false;
if (!window.desktopCli) urlParams['ui'] = 'fusion';
if (window.cliSvg) urlParams['chrome'] = '0';
urlParams['dev'] = '0';
urlParams['pwa'] = '0';
urlParams['isGoogleFontsEnabled'] = '0';`)
// Keep the localhost startup order without references to the omitted Electron and dev scripts.
replace(bootstrap,/\/\/ Changes paths for local development environment[\s\S]*?(?=\/\/ Adds basic error handling)/,`
if(window.cliProfile) window.cliProfile.bootstrap=Date.now();
mxscript('js/PreConfig.js', function() {
    mxscript('js/app.min.js', function() {
        if (!window.desktopCli) {
            Editor.isSettingsEnabled = () => true;
            EditorUi.prototype.isScratchpadEnabled = () => true;
        }
        if (!window.desktopCli && !window.mxLanguage) {
            window.mxLanguage = mxClient.language = localStorage.getItem('desktop.language') || window.systemDiagramLanguage();
        }
        mxScriptsLoaded = true;
        checkAllLoaded();
        mxscript('js/PostConfig.js');
    });
});
`)
