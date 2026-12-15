import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

// Only use a local, signed, matching macOS release. Never unpack the Electron runtime.
export function copyFusion(app, out, version) {
  execFileSync('/usr/bin/codesign',['--verify','--strict',
    '-R=identifier "com.jgraph.drawio.desktop" and anchor apple generic and certificate leaf[subject.OU] = "UZEUFB4N53"',app])
  const installed = execFileSync('/usr/libexec/PlistBuddy',['-c','Print CFBundleShortVersionString',
    join(app,'Contents/Info.plist')],{encoding:'utf8'}).trim()
  assert.equal(installed,version,'Fusion requires the matching draw.io desktop release')
  const archive = readFileSync(join(app,'Contents/Resources/app.asar'))
  // ASAR contains a length-prefixed JSON index. Offsets start after its padded header.
  const base = 8 + archive.readUInt32LE(4)
  const index = JSON.parse(archive.toString('utf8',16,16 + archive.readUInt32LE(12)))
  for (const name of ['js/bootstrap.js','js/app.min.js','js/extensions.min.js','js/fusion.min.js','styles/fusion.min.css','html-export.js']) {
    const prefix = name === 'html-export.js' ? 'src/main/' : 'drawio/src/main/webapp/'
    const entry = (prefix+name).split('/').reduce((dir,key)=>dir?.files?.[key],index)
    assert(entry?.size && !entry.unpacked && entry.integrity?.algorithm === 'SHA256',name)
    const start = base + Number(entry.offset)
    const bytes = archive.subarray(start,start + entry.size)
    assert.equal(createHash('sha256').update(bytes).digest('hex'),entry.integrity.hash,name)
    writeFileSync(join(out,name),bytes)
  }
}
