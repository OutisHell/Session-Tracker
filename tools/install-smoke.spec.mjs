// Run against the staged tree, with a fresh fake Orca host and an isolated Codex home.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
const {chromium}=createRequire(import.meta.url)('playwright')
const root=resolve(process.env.RELEASE_ROOT||'.')
const file=name=>pathToFileURL(join(root,name))
const manifest=JSON.parse(await readFile(file('orca-plugin.json'),'utf8'))
const {start}=await import(file(manifest.main))
const {createSetup}=await import(file('src/setup.mjs'))

test('fresh public install opens in English, leaves the home alone until consent, then installs and removes only its own files',async t=>{
  const home=await mkdtemp(join(tmpdir(),'board-clean-'))
  const storageRoot=join(home,'.orca-task-tracker'),methods=new Map(),store=new Map(),calls=[]
  const settings=new Map(manifest.contributes.settings.map(s=>[s.key,s.default]))
  const host={grantedCapabilities:[],events:{on(){}},panels:{handle:(k,f)=>methods.set(k,f),post(){}},
    settings:{get:k=>settings.get(k),set:(k,v)=>{settings.set(k,v)}},
    storage:{get:k=>store.get(k),set:(k,v)=>{store.set(k,v)},delete:k=>{store.delete(k)}}}
  const run=async cmd=>{
    calls.push(cmd)
    if(cmd==='worktree')return {worktrees:[{hostId:'local',repoId:'demo',repo:'Sample',worktreeId:'demo-tree',agents:[{
      orcaSessionId:'clean-room',paneKey:'tab:pane',state:'done',displayName:'Local demo session',stateStartedAt:1}]}]}
    if(cmd==='repo')return {repos:[]}
    throw Error('Unexpected host command '+cmd)
  }
  const setup=createSetup({home,env:{},detect:async()=>({node:true,codex:true})})
  const stop=start(host,{storageRoot,run,setup,enrich(){},monitor:async()=>{}})
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
  t.after(async()=>{await browser.close();stop();await rm(home,{recursive:true,force:true})})
  const page=await browser.newPage({viewport:{width:360,height:725}})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.exposeFunction('boardCall',(name,data)=>methods.get(name)(data||{}))
  await page.exposeFunction('boardGet',k=>store.get(k))
  await page.exposeFunction('boardSet',(k,v)=>{store.set(k,v)})
  await page.addInitScript(()=>{window.orca={storage:{get:window.boardGet,set:window.boardSet},plugin:{request:(k,d)=>window.boardCall(k,d),on(){}}}})
  const get=s=>page.locator(s)
  await page.goto(file('ui/board.html').href)
  await get('html[lang="en"] #setup-save:enabled').waitFor()
  assert.deepEqual(await readdir(home),['.orca-task-tracker'])
  assert.equal(settings.get('registration'),'manual')
  assert.equal(settings.get('completionReport'),false)
  assert.equal(await get('#setup-install').isChecked(),false)
  if(process.env.SETUP_SHOT)await page.screenshot({path:process.env.SETUP_SHOT})
  await get('#setup-install').check()
  await get('#setup-auto').check()
  await get('#setup-reports').check()
  await get('#setup-language').selectOption('ko')
  await get('#setup[lang="ko"]').waitFor()
  assert.match(await get('#setup-hook-info').innerText(),/자동 등록/)
  assert.equal(settings.get('language'),'en')
  assert.deepEqual(await readdir(home),['.orca-task-tracker'])
  await get('#setup-save').click()
  await get('html[lang="ko"] #setup:not([open])').waitFor({state:'attached'})
  assert.match(await readFile(join(home,'.codex','AGENTS.md'),'utf8'),/register\.mjs/)
  assert.equal(settings.get('registration'),'ai')
  assert.equal(settings.get('completionReport'),true)
  assert.equal((await setup({action:'status'})).skill,'managed')
  await page.reload()
  await get('#board .blank').waitFor()
  assert.equal(await get('#setup').isVisible(),false)
  await get('#add').click()
  await get('#reg-project:enabled').waitFor()
  await get('#reg-project').selectOption({label:'Sample'})
  await get('#reg-worktree').selectOption({index:1})
  await get('#session').selectOption('clean-room')
  await get('#title').fill('Test the first task')
  await get('#save').click()
  await get('#manager').waitFor({state:'hidden'})
  await get('.card-title').filter({hasText:'Test the first task'}).waitFor()
  await get('#preferences').click()
  await get('#setup-open').click()
  await get('#setup-remove').click()
  await get('#setup-confirm-remove').click()
  await get('#setup-install:enabled').waitFor()
  assert.equal((await setup({action:'status'})).skill,'absent')
  assert.equal(settings.get('completionReport'),false)
  assert.equal(settings.get('registration'),'manual')
  assert.equal((await methods.get('board.view')({})).cards.length,1)
  assert.ok(calls.every(cmd=>['worktree','repo'].includes(cmd)))
  assert.deepEqual(errors,[])
})
