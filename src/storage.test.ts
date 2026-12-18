import {test,assert} from 'orca/testing'
import {mkdtemp,rm,readFile,writeFile,mkdir,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {start} from './worker.mjs'
import {register,readTasks} from '../skill/task-tracker/scripts/tasks.mjs'
import {readJournal} from '../skill/task-tracker/scripts/journal.mjs'
import {currentPath} from '../skill/task-tracker/scripts/location.mjs'

async function fixture(t) {
  const root=await mkdtemp(join(tmpdir(),'board-locations-'))
  const original=join(root,'tasks'), target=join(root,'개인 저장소','task board')
  const row=await register({id:'test-id'},'First task',original)
  const methods=new Map(),store=new Map()
  const host={events:{on(){}},panels:{handle:(k,fn)=>methods.set(k,fn),post(){}},
    storage:{get:k=>store.get(k),set:(k,v)=>store.set(k,v),delete:k=>store.delete(k)}}
  const boot=()=>start(host,{storageRoot:root,run:async()=>({worktrees:[]}),monitor:async()=>{},enrich:()=>{}})
  let off=boot()
  t.after(async()=>{off();await rm(root,{recursive:true,force:true})})
  const call=(name,input={})=>methods.get('board.'+name)(input)
  const change=path=>call('storage',{action:'change',path})
  await call('view')
  return {root,original,target,row,call,change,restart(){off();off=boot()}}
}

test('archives and their journals move with the configured storage folder',async t=>{
  const f=await fixture(t)
  await f.call('action',{...f.row,action:'hold'})
  await f.call('remove',{items:[f.row],note:'Waiting for design'})
  await f.change(f.target)
  f.restart()
  await f.call('view')
  const [row]=(await f.call('records')).items
  assert.ok(row.archived)
  assert.equal((await f.call('history',row)).entries.at(-1).summary,'Waiting for design')
  await f.call('archive',{...row,action:'restore'})
  assert.equal((await f.call('view')).cards[0].lane,'held')
})

test('storage folder switches the running worker and skill together, preserving history, old files and return to default',async t=>{
  const f=await fixture(t)
  assert.equal((await f.call('storage')).path,f.original)
  await f.call('action',{...f.row,action:'hold'})
  const old=(await readJournal(f.original,f.row.id)).entries
  assert.ok(old.some(e=>e.type==='hold'))
  await f.change(f.target)
  assert.equal(currentPath(f.root),f.target)
  assert.deepEqual((await readJournal(f.target,f.row.id)).entries,old)
  assert.equal((await f.call('view')).cards[0].lane,'held')
  await f.call('action',{...f.row,action:'edit',title:'Updated'})
  assert.equal((await readTasks(f.target)).tasks[0].title,'Updated')
  assert.equal((await readTasks(f.original)).tasks[0].title,'First task')
  f.restart()
  assert.equal((await f.call('view')).cards[0].title,'Updated')
  await f.change(f.original)
  assert.equal(currentPath(f.root),f.original)
  assert.equal((await readTasks(f.original)).tasks[0].title,'Updated')
  assert.ok((await readJournal(f.original,f.row.id)).entries.some(e=>e.type==='edit'))
  assert.ok((await readdir(f.original)).includes('settings.state'))
  await f.change(f.target)
  assert.equal(currentPath(f.root),f.target)
})

test('storage rejects unrelated files, nested paths, changed backups and conflicting folders without changing the source',async t=>{
  const f=await fixture(t)
  await mkdir(f.target,{recursive:true})
  const unrelated=join(f.target,'personal.json')
  await writeFile(unrelated,'keep me')
  for(const p of ['','relative',f.target,join(f.original,'inside'),f.root]){
    await assert.rejects(f.change(p))
    assert.equal(currentPath(f.root),f.original)
  }
  assert.equal(await readFile(unrelated,'utf8'),'keep me')
  const other=join(f.root,'clean')
  await f.change(other)
  await writeFile(join(f.original,'test-id.json'),'edited elsewhere')
  await assert.rejects(f.change(f.original))
  assert.equal(currentPath(f.root),other)
  assert.equal((await f.call('view')).cards[0].title,'First task')
  assert.equal(await readFile(join(f.original,'test-id.json'),'utf8'),'edited elsewhere')
})
