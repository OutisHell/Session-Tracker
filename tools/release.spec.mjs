import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {readFile,readdir,lstat} from 'node:fs/promises'
import {resolve,relative,join} from 'node:path'
const root=resolve(process.env.RELEASE_ROOT||'.')
const read=name=>readFile(join(root,name),'utf8')
test('the public repository can be uploaded from its root, without compression, personal state or local paths',async()=>{
  const data=JSON.parse(await read('orca-plugin.json'))
  assert.equal(data.manifestVersion,2)
  assert.equal(data.id,'session-kanban')
  assert.equal(data.name,'Session Tracker')
  assert.equal(data.license,'MIT')
  assert.match(await read('LICENSE'),/MIT License[\s\S]+Session Tracker contributors/)
  assert.match(data.version,/^\d+\.\d+\.\d+$/)
  assert.ok(data.license && !data.publisher)
  for(const file of ['LICENSE','README.md','README.ko.md','PRIVACY.md','CHANGELOG.md',data.main,'skill/task-tracker/SKILL.md','ui/setup.js','vendor/lucide-nodes.json']) assert.ok((await read(file)).length>60,file)
  const defaults=Object.fromEntries(data.contributes.settings.map(s=>[s.key,s.default]))
  assert.equal(defaults.completionReport,false)
  assert.equal(defaults.registration,'manual')
  assert.equal(defaults.language,'en')
  assert.equal(defaults.directChat,undefined)
  assert.match(await read('ui/board.html'),/data-welcome/)
  // Git checkouts can contain ignored build outputs. An extracted archive must be clean as-is.
  const entries=existsSync(join(root,'.git'))
    ? execFileSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean)
    : (await readdir(root,{recursive:true,withFileTypes:true})).filter(e=>!e.isDirectory()).map(e=>relative(root,join(e.parentPath,e.name)).replaceAll('\\','/'))
  for(const path of ['orca-plugin.json','ui/board.html','tools/preview.mjs','tools/board-ui.spec.mjs','tools/build-release.mjs','package-lock.json']) assert.ok(entries.includes(path),path)
  assert.equal(entries.includes('vendor/desktop.cjs'),false)
  for(const file of entries) {
    assert.ok((await lstat(join(root,file))).isFile(),file)
    assert.doesNotMatch(file,/^(?:\.orca\/|\.localize\/|plugin\/|release\/|node_modules\/|preview\.html)|\.(?:gz|zip|exe|node|log|state|history|archive|sessionboard|env)$/i,file)
    if(!/\.png$/.test(file)) {
      const content=await read(file)
      assert.ok(!/\0|[A-Z]:[\\/]+Users[\\/]+|\/Users\/[a-z][\w.-]+\/|agent-session-attachments[\\/]/i.test(content),file)
    }
  }
})
test('listing uses compliant icon, cover and distinct screen captures',async()=>{
  const m=JSON.parse(await read('orca-plugin.json'))
  const files=[m.icon,m.cover.path,...m.screenshots.map(s=>s.path)]
  assert.ok(m.screenshots.length>=3 && m.screenshots.length<=6 && new Set(files).size===files.length)
  assert.deepEqual(m.screenshots.slice(0,4).map(s=>s.path),['assets/sidebar.png','assets/list.png','assets/compact.png','assets/history.png'])
  assert.match(await read('README.md'),/!\[.*?\]\(assets\/sidebar\.png\)/)
  assert.match(await read('README.ko.md'),/!\[.*?\]\(assets\/sidebar\.png\)/)
  let total=0
  for(const [i,name] of files.entries()){
    const buf=await readFile(join(root,name))
    total+=buf.length
    assert.equal(buf.toString('ascii',1,4),'PNG')
    const w=buf.readUInt32BE(16),h=buf.readUInt32BE(20)
    if(i===0) assert.ok(w===h && w>=128 && buf.length<=256*1024)
    if(i===1) assert.ok(w>=800 && h>=500 && w*10===h*16 && buf.length<=1024*1024)
    if(i>=2) assert.ok(w>=1280 && h>=800 && buf.length<=1536*1024)
    if(name==='assets/list.png') assert.equal(w*10,h*16,'The cover needs a 16:10 full window')
  }
  assert.ok(total<8*1024*1024)
})
