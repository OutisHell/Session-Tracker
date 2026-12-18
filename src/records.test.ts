import {test,assert} from 'orca/testing'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {start} from './worker.mjs'
import {register} from '../skill/task-tracker/scripts/tasks.mjs'
import {readJournal,saveJournal} from '../skill/task-tracker/scripts/journal.mjs'
import {recordQuery} from './records.mjs'

test('a targeted follow-up omits other tasks and assignments but keeps the latest status and full counts',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'evidence-scope-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const one=await register({id:'first'},'정산',dir)
  const two=await register({id:'second'},'Private task',dir)
  const h=await readJournal(dir,one.id)
  const now=Date.now()+100
  h.entries=[{type:'registered',at:now-90,title:'환불'},
    {type:'complete',at:now-80,summary:'오류 수정'},{type:'reopen',at:now-70},
    {type:'assigned',at:now-60,title:'정산'},{type:'complete',at:now-50,summary:'Private report'}]
  await saveJournal(dir,one.id,h)
  const ask=async data=>{
    assert.equal(data.stats.tasks,2)
    assert.equal(data.stats.completed,2)
    assert.ok(data.events.some(e=>e.summary==='오류 수정'))
    assert.ok(data.events.some(e=>e.type==='reopen'))
    assert.ok(!JSON.stringify(data.events).includes('Private'))
    return {answer:'OK',sources:[0]}
  }
  const question='환불은 어떻게 됐어?'
  await recordQuery(dir,[one,two],{kind:'question',question},{now,ask})
  await recordQuery(dir,[one,two],{kind:'question',question:'그 다음은?',previous:{question,answer:'OK'}},{now,ask})
})

test('records respect project identity, archived scopes and stale profile changes before inference',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'records-'))
  const methods=new Map(),storage=new Map(),calls=[]
  const host={grantedCapabilities:[],events:{on(){}},panels:{handle:(name,fn)=>methods.set(name,fn),post(){}},
    settings:{get:k=>k==='language'?'ja':undefined},
    storage:{get:k=>storage.get(k),set:(k,v)=>storage.set(k,v),delete:k=>storage.delete(k)}}
  const names=['home','work']
  const worktrees=names.map(id=>({hostId:'local',repoId:id,worktreeId:id,repo:'Same',
    agents:[{orcaSessionId:id,paneKey:'p:'+id,state:'done',stateStartedAt:1,displayName:'Conversation should never leave'}]}))
  const run=async cmd=>{assert.equal(cmd,'worktree');return {worktrees}}
  const ask=async(data,signal,language)=>{calls.push({data,language});return {answer:'Answer',sources:[0,0,999]}}
  const off=start(host,{dir,run,ask,enrich(){},monitor:async()=>{}})
  t.after(async()=>{off();await rm(dir,{recursive:true,force:true})})
  const call=(name,data={})=>methods.get('board.'+name)(data)
  await call('view')
  for(const id of names) await register({id,project:'Same'},id+' description',dir)
  const all=await call('view',{force:true,catalog:true})
  await call('remove',{items:[all.cards.find(c=>c.id==='work')],note:'Payment fixed'})
  const key=all.choices.find(s=>s.id==='work').projectKey
  await call('profiles',{action:'save',id:'work',name:'Office',keys:[key],revision:0})
  const {profile,revision,items}=await call('records')
  assert.deepEqual(items.map(i=>i.id),['work'])
  const query={profile,revision,period:'all',kind:'question',question:'Payment?'}
  const result=await call('insights',query)
  assert.equal(result.sources.length,1)
  assert.equal(result.sources[0].id,'work')
  assert.equal(calls[0].language,'ja')
  const payload=JSON.stringify(calls[0])
  assert.ok(payload.includes('Payment fixed') && !payload.includes('home description') && !payload.includes('Conversation should'))
  await call('profiles',{action:'select',id:'personal'})
  await assert.rejects(call('insights',query))
  await assert.rejects(call('archive',{...items[0],action:'restore'}))
  await assert.rejects(call('history',items[0]))
  assert.equal(calls.length,1)
})

test('record retrieval ranks older evidence, redacts credentials, limits input and computes period stats without AI',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'evidence-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const row=await register({id:'sample'},'Work',dir)
  const now=new Date(2026,8,9,15).getTime()
  const h=await readJournal(dir,row.id)
  h.entries=[{type:'registered',title:'Initial',at:now-40*86400000},
    {type:'complete',at:now-30*86400000,summary:'Older period'},
    {type:'complete',at:now-5000,summary:'Refund API token=private-value',extra:'sensitive'}]
  for(let i=0;i<120;i++) h.entries.push({type:'working',at:now-1000+i})
  await saveJournal(dir,row.id,h)
  const input={kind:'stats',period:'week'}
  const result=await recordQuery(dir,[row],input,{now})
  assert.equal(result.stats.completed,1)
  assert.equal(result.stats.tasks,1)
  const response=await recordQuery(dir,[row],{...input,kind:'question',question:'Refund API?'},{now,ask:async data=>{
    const text=JSON.stringify(data)
    assert.ok(text.includes('Refund API') && !text.includes('sensitive') && !text.includes('private-value') && !text.includes('Older period'))
    assert.ok(data.events.length<=60)
    return {answer:'OK',sources:[0]}
  }})
  assert.equal(response.sources[0].at,now-5000)
  assert.ok(response.limited)
  const empty=await recordQuery(dir,[row],{kind:'summary',period:'today'},{now:now+86400000,ask:()=>assert.fail()})
  assert.equal(empty.stats.tasks,0)
})
