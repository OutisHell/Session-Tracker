import { test,assert } from 'orca/testing'
import { mkdtemp,readFile,writeFile,mkdir,readdir,rm,symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createSetup } from './setup.mjs'

async function fixture(t) {
  const home=await mkdtemp(join(tmpdir(),'session-board-onboarding-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  const root=join(home,'.codex'), skill=join(root,'skills','task-tracker'), doc=join(root,'AGENTS.md')
  const call=createSetup({home,env:{},detect:async()=>({node:true,codex:false})})
  return {home,root,skill,doc,call,run:(action,auto=false)=>call({action,auto,confirm:true})}
}

test('setup inspects without writes and round-trips a managed installation without losing unrelated instructions',async t=>{
  const f=await fixture(t)
  const initial=await f.call({action:'status'})
  assert.equal(initial.skill,'absent')
  assert.equal(initial.codex,false)
  assert.deepEqual(await readdir(f.home),[])
  await assert.rejects(f.call({action:'install',auto:true}))
  await mkdir(f.root)
  const base='\uFEFF# Home\r\nKeep this text'
  await writeFile(f.doc,base)
  const skill=await f.run('install')
  assert.equal(skill.skill,'managed')
  assert.equal(skill.hook,'absent')
  assert.equal(await readFile(f.doc,'utf8'),base)
  await f.run('install',true)
  const installed=await f.run('install',true)
  assert.equal(installed.hook,'managed')
  const text=await readFile(f.doc,'utf8')
  assert.equal(text.split('register.mjs').length,2)
  assert.ok(text.includes(' --auto '))
  assert.ok(!JSON.stringify(installed).includes('Keep this'))
  await writeFile(f.doc,text+'\r\nUser edit')
  const after=await f.run('remove')
  assert.equal(after.skill,'absent')
  assert.equal(after.hook,'absent')
  assert.equal(await readFile(f.doc,'utf8'),base+'\r\nUser edit')
  await assert.rejects(readFile(join(f.skill,'SKILL.md')))
})

test('setup preserves unowned and locally modified files, including existing instructions',async t=>{
  const f=await fixture(t)
  await mkdir(f.skill,{recursive:true})
  const file=join(f.skill,'SKILL.md')
  await writeFile(file,'my copy')
  const rule='My task-tracker/scripts/register.mjs rule'
  await writeFile(f.doc,rule)
  assert.equal((await f.run('status')).skill,'external')
  await assert.rejects(f.run('install',true))
  await f.run('remove')
  assert.equal(await readFile(file,'utf8'),'my copy')
  await rm(f.skill,{recursive:true})
  await f.run('install',true)
  assert.equal(await readFile(f.doc,'utf8'),rule)
  await writeFile(file,'local edits')
  assert.equal((await f.run('status')).skill,'modified')
  await assert.rejects(f.run('remove'))
  assert.equal(await readFile(file,'utf8'),'local edits')
  assert.equal(await readFile(f.doc,'utf8'),rule)
})

test('setup rejects linked paths and custom homes without touching their targets',async t=>{
  const f=await fixture(t)
  const other=join(f.home,'external')
  await mkdir(other)
  await symlink(other,f.root,'junction')
  await assert.rejects(f.run('install',true))
  assert.deepEqual(await readdir(other),[])
  const custom=createSetup({home:f.home,env:{CODEX_HOME:other}})
  await assert.rejects(custom({action:'install',confirm:true}))
  assert.deepEqual(await readdir(other),[])
})

test('setup removes a newly created instruction file but retains preexisting empty files and later edits',async t=>{
  const f=await fixture(t)
  await f.run('install',true)
  await f.run('disable')
  await assert.rejects(readFile(f.doc),{code:'ENOENT'})
  await writeFile(f.doc,'')
  await f.run('install',true)
  await f.run('disable')
  assert.equal(await readFile(f.doc,'utf8'),'')
  await rm(f.doc)
  await f.run('install',true)
  await writeFile(f.doc,(await readFile(f.doc,'utf8'))+'Keep me')
  await f.run('remove')
  assert.equal(await readFile(f.doc,'utf8'),'Keep me')
})
