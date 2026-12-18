import { test, assert } from 'orca/testing'
import { mkdtemp,rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { start } from './worker.mjs'
import { register } from '../skill/task-tracker/scripts/tasks.mjs'
import { registerHere,writeState } from '../skill/task-tracker/scripts/registry.mjs'
import { reportFor,readJournal,saveJournal } from '../skill/task-tracker/scripts/journal.mjs'

async function fixture(t,kind='chat',enabled=true) {
  const dir=await mkdtemp(join(tmpdir(),'board-journal-'))
  const methods=new Map(), storage=new Map(), events=new Map(), sent=[]
  const agent={orcaSessionId:'local-id',paneKey:kind==='chat'?'structured-agent-session-chat':'tab:pane',
    agentType:'codex',displayName:'Original',state:'done',stateStartedAt:1}
  const tree={hostId:'local',worktreeId:'ws',agents:[agent]}
  const term={worktreeId:'ws',tabId:'tab',leafId:'pane',executionHostId:'local',connected:true,writable:true,
    incarnationId:'inc',handle:'term_here'}
  const host={grantedCapabilities:['terminal:send','agent:read'],events:{on:(k,f)=>events.set(k,f)},
    settings:{get:k=>k==='completionReport'?enabled:k==='language'?'es':undefined},
    panels:{handle:(k,f)=>methods.set(k,f),post(){}},
    storage:{get:k=>storage.get(k),set:(k,v)=>storage.set(k,v),delete:k=>storage.delete(k)}}
  const run=async (...args)=>{
    if(args[0]==='worktree') return {worktrees:[tree]}
    if(args[0]==='terminal' && args[1]==='list') return {terminals:[term]}
    if(args[1]==='send') { sent.push(args);if(term.fail) throw Error('not sent'); return {requestId:'receipt'} }
    throw Error('unexpected '+args.join(' '))
  }
  const boot=()=>start(host,{dir,run,enrich:()=>{},monitor:async()=>{}})
  let off=boot()
  t.after(async()=>{off();await rm(dir,{recursive:true,force:true})})
  const call=(name,data={})=>methods.get('board.'+name)(data)
  const view=async()=>(await call('view',{force:true})).cards[0]
  await view()
  const row=await register({id:agent.orcaSessionId},'Original task',dir)
  const act=(action,title)=>call('action',{id:row.id,version:row.version,action,title})
  const history=()=>call('history',{id:row.id,version:row.version})
  const key=()=>sent.at(-1).join(' ').match(/[a-f0-9-]{36}/)[0]
  const report=(token,text)=>reportFor(dir,row.id,token,text)
  const next=async state=>{
    await new Promise(resolve=>setTimeout(resolve,6))
    agent.state=state;agent.stateStartedAt=Date.now()
    return view()
  }
  await view()
  return {dir,act,call,agent,term,tree,view,history,key,report,next,sent,row,events,reboot(){off();off=boot()}}
}

test('completion report is scoped to one session, suppresses its own turn and summarizes only new work',async t=>{
  const f=await fixture(t)
  await f.act('complete')
  assert.equal(f.sent.length,1)
  assert.deepEqual(f.sent[0].slice(0,3),['agent','send','local-id'])
  assert.ok(f.sent[0][3].includes('$task-tracker'))
  assert.ok(!f.sent[0][3].includes('Original task'))
  const key=f.key()
  assert.equal((await f.report(key)).language,'Spanish')
  await assert.rejects(reportFor(f.dir,'wrong',key,'bogus'))
  await assert.rejects(f.report('bad','bogus'))
  assert.equal((await f.next('working')).lane,'complete')
  assert.equal((await f.view()).report,'pending')
  assert.ok((await registerHere({id:f.row.id},'report prompt',true,f.dir)).skipped)
  await f.report(key,'Se corrigió el filtro.')
  await assert.rejects(f.report(key,'overwrite'))
  assert.equal((await f.next('done')).lane,'complete')
  f.reboot()
  assert.equal((await f.view()).report,'saved')
  assert.equal((await f.history()).entries.filter(e=>e.type==='working').length,0)
  await f.act('reopen')
  await f.act('complete')
  assert.equal(f.sent.length,1)
  assert.equal((await f.next('working')).lane,'working')
  assert.equal((await f.next('done')).lane,'waiting')
  await f.act('complete')
  assert.equal(f.sent.length,2)
  assert.notEqual(key,f.key())
  const context=await f.report(f.key())
  assert.equal(context.previous.summary,'Se corrigió el filtro.')
  assert.equal(context.round,2)
  await f.report(f.key(),'Se añadieron pruebas.')
  await f.next('done')
  const result=await f.history()
  assert.deepEqual(result.entries.filter(e=>e.summary).map(e=>e.summary),['Se corrigió el filtro.','Se añadieron pruebas.'])
  assert.ok(!JSON.stringify(result).includes(f.key()))
  assert.equal((await f.view()).lane,'complete')
})

test('completion report delivery failure is retryable, scoped to a live terminal and never sends shell text',async t=>{
  const f=await fixture(t,'terminal')
  f.term.fail=true
  await f.act('complete')
  assert.equal((await f.view()).lane,'complete')
  assert.equal((await f.view()).report,'failed')
  assert.deepEqual(f.sent[0].slice(0,4),['orchestration','send','--to','term_here'])
  const old=f.key()
  f.term.fail=false
  await f.act('retry-report')
  assert.equal(f.sent.length,2)
  await assert.rejects(f.report(old,'late'))
  await assert.rejects(f.act('retry-report'))
  await f.act('reopen')
  await assert.rejects(f.report(f.key(),'stale'))
  await f.next('working');await f.next('done')
  f.term.connected=false
  await f.act('complete')
  assert.equal(f.sent.length,2)
  assert.equal((await f.view()).report,'failed')
})

test('history tracks status changes and survives archiving even without completion reports',async t=>{
  const f=await fixture(t,'chat',false)
  const event=f.events.get('agent.status.changed')
  for(const state of ['working','working','blocked','done'])
    event({paneKey:f.agent.paneKey,state,stateStartedAt:Date.now()})
  await new Promise(r=>setTimeout(r,140))
  const logged=await readJournal(f.dir,f.row.id)
  assert.deepEqual(logged.entries.slice(-3).map(e=>e.type),['working','blocked','done'])
  await f.act('hold');await f.act('unhold');await f.act('complete')
  assert.equal(f.sent.length,0)
  const list=(await f.history()).entries.map(e=>e.type)
  assert.ok(['registered','hold','unhold','complete'].every(k=>list.includes(k)))
  await f.call('remove',{items:[f.row]})
  assert.deepEqual((await readJournal(f.dir,f.row.id)).entries.map(e=>e.type),[...list,'archive'])
})

test('archive stops tracking, survives restarts and restores the completed assignment with its evidence',async t=>{
  const f=await fixture(t)
  await assert.rejects(f.call('remove',{items:[f.row],note:'token=private-value'}))
  assert.ok(await f.view())
  await f.act('complete')
  await assert.rejects(f.call('remove',{items:[f.row]}))
  await f.report(f.key(),'Saved the filters.')
  await f.next('done')
  await f.call('remove',{items:[f.row],note:'Review tomorrow'})
  assert.equal(await f.view(),undefined)
  assert.ok((await registerHere({id:f.row.id},'automatic',true,f.dir)).skipped)
  f.reboot()
  assert.equal(await f.view(),undefined)
  const archive=(await f.call('records')).items[0]
  assert.ok(archive.archived)
  const log=await f.call('history',archive)
  assert.equal(log.entries.at(-1).summary,'Review tomorrow')
  assert.equal(log.entries.filter(e=>e.type==='complete').length,1)
  assert.equal(log.entries.find(e=>e.type==='complete').summary,'Saved the filters.')
  await assert.rejects(f.call('archive',{...archive,action:'purge'}))
  await f.call('archive',{...archive,action:'restore'})
  const c=await f.view()
  assert.equal(c.lane,'complete')
  assert.notEqual(c.version,archive.version)
  assert.equal((await f.call('history',c)).entries.at(-1).type,'restore')
  await assert.rejects(f.call('archive',{...archive,action:'purge',confirm:true}))
  await f.call('remove',{items:[c]})
  const saved=(await f.call('records')).items[0]
  await f.call('archive',{...saved,action:'purge',confirm:true})
  assert.equal((await f.call('records')).items.length,0)
  assert.equal((await readJournal(f.dir,c.id)).entries.length,0)
  assert.equal(await f.view(),undefined)
})

test('restart between restoring the card and saving its journal preserves the assignment',async t=>{
  const f=await fixture(t)
  await f.call('remove',{items:[f.row],note:'Keep this evidence'})
  const id=f.row.id, before=await readJournal(f.dir,id)
  await writeState(f.dir,id+'.json',{...f.row,version:'fresh',restoredFrom:f.row.version})
  f.reboot()
  const restored=await f.view()
  assert.equal(restored.version,'fresh')
  const h=await readJournal(f.dir,id)
  assert.equal(h.assignment,before.assignment)
  assert.equal(h.entries.filter(e=>e.type==='restore').length,1)
  assert.equal(h.entries.find(e=>e.type==='archive').summary,'Keep this evidence')
  assert.ok(!(await f.call('records')).items.some(r=>r.archived))
})

test('archived records stop logging events and manual reassignment keeps the previous history',async t=>{
  const f=await fixture(t)
  await f.call('remove',{items:[f.row]})
  await f.next('working')
  assert.equal((await readJournal(f.dir,f.row.id)).entries.at(-1).type,'archive')
  await registerHere({id:f.row.id},'Different assignment',false,f.dir)
  const c=await f.view()
  assert.equal(c.title,'Different assignment')
  assert.equal((await f.call('records')).items.filter(r=>r.archived).length,0)
  assert.ok((await f.call('history',c)).entries.some(e=>e.type==='archive'))
})

test('completion report survives a worker restart, expires safely and never attaches to a replacement task',async t=>{
  const f=await fixture(t)
  await f.act('complete')
  const old=f.key()
  f.reboot()
  assert.equal((await f.view()).report,'pending')
  await assert.rejects(f.report(old,'token=some-sensitive-value'))
  await assert.rejects(f.report(old,'x'.repeat(801)))
  const h=await readJournal(f.dir,f.row.id)
  h.guard.until=Date.now()-1
  await saveJournal(f.dir,f.row.id,h)
  await assert.rejects(f.report(old,'late'))
  assert.equal((await f.view()).report,'failed')
  assert.equal((await f.view()).lane,'complete')
  assert.equal(f.sent.length,1)
  await f.act('retry-report')
  const next=await register({id:f.row.id},'Separate assignment',f.dir)
  await assert.rejects(f.report(f.key(),'wrong task'))
  const card=await f.view()
  assert.equal(card.lane,'waiting')
  assert.equal(card.version,next.version)
  await f.call('action',{action:'complete',id:next.id,version:next.version})
  const context=await f.report(f.key())
  assert.equal(context.previous,null)
  assert.equal(context.round,1)
  assert.equal(context.title,'Separate assignment')
})

test('completion report ignores tool activity in the same turn, terminal idle and edits keep the baseline',async t=>{
  const f=await fixture(t,'terminal')
  await f.act('complete')
  const key=f.key()
  await f.next('working')
  assert.equal((await f.next('working')).lane,'complete')
  await f.report(key,'Primera parte')
  assert.equal((await f.next('waiting')).lane,'complete')
  await f.act('edit','Renamed only')
  const renamed=await f.view()
  assert.equal(renamed.report,'saved')
  assert.equal((await f.next('working')).lane,'working')
  await f.next('done')
  await f.call('action',{action:'complete',id:renamed.id,version:renamed.version})
  const ctx=await f.report(f.key())
  assert.equal(ctx.round,2)
  assert.equal(ctx.previous.summary,'Primera parte')
})

test('completion report only goes to the coordinator and a new child turn makes a new round',async t=>{
  const f=await fixture(t)
  const sub={orcaSessionId:'kid',paneKey:'t:sub',state:'done',stateStartedAt:1}
  f.tree.agents.push(sub)
  await f.view()
  await f.call('group',{parent:f.row.id,add:['kid'],remove:[]})
  await f.act('complete')
  await f.report(f.key(),'First group result')
  await f.next('done')
  assert.equal(f.sent.length,1)
  sub.state='working';sub.stateStartedAt=Date.now()+1
  assert.equal((await f.view()).lane,'working')
  sub.state='done';sub.stateStartedAt=Date.now()
  await f.view()
  await f.act('complete')
  assert.equal(f.sent.length,2)
  assert.equal((await f.report(f.key())).round,2)
  assert.ok(f.sent.every(args=>args[2]===f.row.id))
})
