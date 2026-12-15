import assert from 'node:assert/strict'
import {execFileSync, spawnSync} from 'node:child_process'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {inflateSync} from 'node:zlib'
import {PDFDocument} from '@cantoo/pdf-lib'

const exe = resolve(process.argv[2] || 'release/draw.io Tauri.app/Contents/MacOS/drawio-tauri')
const dir = mkdtempSync(join(tmpdir(), 'drawio-cli-'))
const page = label => `<diagram id="${label}" name="${label}"><mxGraphModel><root>
<mxCell id="0"/><mxCell id="1" parent="0"/><mxCell id="2" parent="0" visible="0"/>
<mxCell id="3" value="Visible-${label}" vertex="1" parent="1"><mxGeometry x="5" y="5" width="120" height="40" as="geometry"/></mxCell>
<object id="4" label="Hidden-${label}" code="layer-2"><mxCell vertex="1" parent="2"><mxGeometry x="30" y="70" width="120" height="40" as="geometry"/></mxCell></object>
</root></mxGraphModel></diagram>`

function run(args, expected = 0) {
  const result = spawnSync(exe, ['-x','--timeout','20', ...args], {
    cwd:dir, encoding:'utf8', timeout:90000, env:{...process.env, HOME:dir}
  })
  if (result.error) throw result.error
  assert.equal(result.status, expected, args.join(' ') + '\n' + result.stdout + result.stderr)
  console.log('PASS', args.join(' '), 'exit', expected)
}
function convert(source, output, ...flags) {
  run([...flags,'-o',output,source])
  return readFileSync(join(dir,output))
}
function write(file, data) {
  writeFileSync(join(dir,file), data)
}

// A minimal Visio package with a real page relationship and a text shape.
function visio() {
  const ns = 'http://schemas.microsoft.com/office/visio/2012/main'
  const rel = 'http://schemas.openxmlformats.org/package/2006/relationships'
  mkdirSync(join(dir,'visio/pages/_rels'), {recursive:true})
  write('visio/document.xml', `<VisioDocument xmlns="${ns}"/>`)
  write('visio/pages/pages.xml', `<Pages xmlns="${ns}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
    <Page ID="0" Name="Sheet" NameU="Sheet"><PageSheet><Cell N="PageWidth" V="8"/><Cell N="PageHeight" V="11"/>
    <Cell N="PageScale" V="1"/><Cell N="DrawingScale" V="1"/></PageSheet><Rel r:id="rId1"/></Page></Pages>`)
  write('visio/pages/_rels/pages.xml.rels', `<Relationships xmlns="${rel}"><Relationship Id="rId1"
    Type="http://schemas.microsoft.com/visio/2010/relationships/page" Target="page1.xml"/></Relationships>`)
  write('visio/pages/page1.xml', `<PageContents xmlns="${ns}"><Shapes><Shape ID="1" Type="Shape">
    <Cell N="PinX" V="2"/><Cell N="PinY" V="2"/><Cell N="Width" V="2"/><Cell N="Height" V="1"/>
    <Cell N="LocPinX" V="1"/><Cell N="LocPinY" V="0.5"/><Text>VisioText</Text></Shape></Shapes></PageContents>`)
  execFileSync('/usr/bin/zip',['-qr','sheet.vsdx','visio'],{cwd:dir})
}
try {
  const source = '中文.drawio'
  const xml = '<mxfile>' + page('One') + page('Two') + '</mxfile>'
  write(source, xml)
  const png = convert(source,'image.png','-p','2','--width','384','-b','8','-t','-e')
  assert.equal(png.readUInt32BE(16), 384)
  assert.equal(png[25], 6)
  const chunks = []
  for (let i=8; i<png.length; i+=png.readUInt32BE(i)+12) {
    if (png.toString('ascii',i+4,i+8) === 'IDAT') chunks.push(png.subarray(i+8,i+8+png.readUInt32BE(i)))
  }
  assert.equal(inflateSync(Buffer.concat(chunks))[4], 0, 'transparent PNG corner')
  const roundTrip = convert('image.png','png.xml','-u').toString()
  assert.match(roundTrip,/Visible-Two/)
  assert.doesNotMatch(roundTrip,/Visible-One/)
  const fitted = convert(source,'fitted.png','--width','255')
  assert.equal(fitted.readUInt32BE(16),255)
  const jpeg = convert(source,'image.jpg','--height','120','-q','75')
  assert.equal(jpeg.readUInt16BE(0),0xffd8)
  assert.match(execFileSync('/usr/bin/sips',['-g','pixelHeight',join(dir,'image.jpg')],{encoding:'utf8'}), /pixelHeight: 120\b/)
  const svg = convert(source,'image.svg','-l','1','--width','401','-t','--embed-svg-metadata',
    '--embed-svg-images','--embed-svg-fonts','false').toString()
  assert.match(svg,/width="401px"/)
  assert.match(svg,/data-meta-code="layer-2"/)
  assert.match(svg,/Hidden-One/)
  assert.doesNotMatch(svg,/Visible-One|Hidden-Two/)
  const embeddedSvg = convert(source,'pages.svg','-a','-u','-e').toString()
  assert.match(embeddedSvg,/<view\b/)
  assert.match(embeddedSvg,/&lt;mxGraphModel/)
  assert.match(convert('pages.svg','svg.xml','-u').toString(),/Visible-Two/)
  const pdf = convert(source,'pages.pdf','-g','1..2','-e','--crop','-s','1.2')
  assert.equal((await PDFDocument.load(pdf)).getPageCount(),2)
  assert.match(convert('pages.pdf','pdf.xml','-u').toString(), /Visible-Two/)
  const json = JSON.parse(convert(source,'first.json','-e').toString())
  assert.equal(json.pages.length,1)
  assert.match(json.data,/Visible-One/)
  assert.match(convert(source,'index.html','-a').toString(),/data-mxgraph=/)
  mkdirSync(join(dir,'batch/sub'), {recursive:true})
  write('batch/sub/graph.mmd','graph TD\nA[MermaidA] --> B[MermaidB]\n')
  write('batch/list.csv','# label: %name%\nname,number\nCsvExample,1\nCsvOther,2\n')
  run(['-r','-f','xml','-u','-o','converted','batch'])
  assert.match(readFileSync(join(dir,'converted/sub/graph.xml'),'utf8'),/MermaidA/)
  assert.match(readFileSync(join(dir,'converted/list.xml'),'utf8'),/CsvExample/)
  assert.match(convert('batch/sub/graph.mmd','static.xml','-u','--mermaid-image','true').toString(),/shape=image/)
  visio()
  assert.match(convert('sheet.vsdx','visio.xml','-u').toString(),/VisioText/)
  write('first.json','protected')
  run(['-k','-o','first.json',source])
  assert.equal(readFileSync(join(dir,'first.json'),'utf8'),'protected')
  run(['-p','3','-o','bad.svg',source],1)
  assert(!existsSync(join(dir,'bad.svg')))
  write('empty.drawio','<notDiagram/>')
  run(['-f','svg','-o','mixed','empty.drawio',source],1)
  assert(!existsSync(join(dir,'mixed/empty.svg')))
  assert(existsSync(join(dir,'mixed/中文.svg')))
  assert.equal(readFileSync(join(dir,source),'utf8'),xml)
  console.log('PASS CLI formats, embedded diagrams, imports, batch and failure handling')
} finally {
  rmSync(dir,{recursive:true,force:true})
}
