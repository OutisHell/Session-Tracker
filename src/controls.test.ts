import { test, assert } from 'orca/testing'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { register, readTasks } from '../skill/task-tracker/scripts/tasks.mjs'
import { defaults, linkSessions, readLinks, readIndex, recordCompletion, registerHere, removeTasks, savePolicy, botSessions } from '../skill/task-tracker/scripts/registry.mjs'
import { inventory, cardFor, applyEvent } from './model.mjs'
import { observe } from './registration.mjs'
import { start } from './worker.mjs'
import { interrupt, bindTerminals, cancelParams } from './session-info.mjs'

const s=(id,bot=false)=>({id,key:'p:'+id,kind:'chat',label:'제목 '+id,agent:'codex',project:'same',workspace:'ws',worktreeId:'ws',since:10,status:'done',bot})
const map=(...items)=>new Map(items.map(i=>[i.id,i]))
const fixture=fn=>async()=>{
  const dir=await mkdtemp(join(tmpdir(),'board-controls-'))
  const state=new Map()
  const orca={storage:{get:k=>state.get(k),set:(k,v)=>state.set(k,v),delete:k=>state.delete(k)}}
  try {await fn(dir,orca)} finally {await rm(dir,{recursive:true,force:true})}
}
test('default refresh requires completion, and only one new assignment consumes it',fixture(async(dir,orca)=>{
  await savePolicy(dir,defaults)
  const a=s('a')
  await observe(orca,dir,new Map(),defaults)
  await observe(orca,dir,map(a),defaults)
  const first=await registerHere(a,'처음 받은 업무',true,dir)
  assert.equal(first.origin,'agent')
  assert.equal((await registerHere(a,'후속 지시',true,dir)).skipped,true)
  await recordCompletion(dir,a.id,{version:first.version,at:20,label:a.label})
  a.label='새 제목'
  assert.equal(await observe(orca,dir,map(a),defaults),0)
  a.since=30
  assert.equal(await observe(orca,dir,map(a),defaults),1)
  const next=await registerHere(a,'두 번째 업무',true,dir)
  assert.equal(next.title,'두 번째 업무')
  assert.equal((await registerHere(a,'덮어쓰기 금지',true,dir)).skipped,true)
  await savePolicy(dir,{...defaults,updateMode:'ai'})
  assert.equal((await registerHere(a,'별도 업무',true,dir)).title,'별도 업무')
  await savePolicy(dir,{...defaults,updateMode:'keep'})
  assert.equal((await registerHere(a,'자동 등록',true,dir)).skipped,true)
  assert.equal((await registerHere(a,'직접 변경',false,dir)).title,'직접 변경')
}))

test('deletion checks every version before writing, detaches only selected cards, and prevents both automatic paths',fixture(async(dir,orca)=>{
  await savePolicy(dir,defaults)
  const a=s('a'),b=s('b'),c=s('c'),sessions=map(a,b,c)
  await linkSessions(dir,sessions,'a',['b','c'],[])
  const tasks=map(...(await readTasks(dir)).tasks)
  await recordCompletion(dir,'a',{version:tasks.get('a').version,at:10})
  await assert.rejects(removeTasks(dir,[tasks.get('a'),{id:'b',version:'old'}]))
  assert.equal((await readTasks(dir)).tasks.length,3)
  await assert.rejects(removeTasks(dir,[{id:'../fake',version:'v'}]))
  assert.deepEqual(await removeTasks(dir,[tasks.get('a'),tasks.get('b')]),['a','b'])
  assert.equal((await readLinks(dir)).size,0)
  assert.equal((await readIndex(dir)).done.has('a'),false)
  await observe(orca,dir,new Map(),defaults)
  assert.equal(await observe(orca,dir,sessions,defaults),0)
  assert.equal((await registerHere(a,'자동',true,dir)).skipped,true)
  assert.deepEqual((await readTasks(dir)).tasks.map(t=>t.id),['c'])
  assert.equal((await registerHere(a,'수동 재등록',false,dir)).title,'수동 재등록')
}))

test('bot metadata, not the workspace name, controls skill, list, groups, automatic registration and existing cards',fixture(async(dir,orca)=>{
  const tree=(id,bot)=>({worktreeId:id,hostId:'local',repo:'Bots',botHome:bot,agents:[{orcaSessionId:id,paneKey:'p:'+id,state:'done',conversationName:'제목 '+id}]})
  const worktrees=[tree('real',false),tree('bot',true),{...tree('other',false),bot:'service-id'}]
  const run=async()=>({worktrees})
  assert.deepEqual([...(await botSessions(run))],['bot','other'])
  const sessions=inventory({worktrees})
  assert.equal(sessions.get('real').bot,false)
  const prefs={...defaults,excludeBots:true}
  await savePolicy(dir,prefs)
  await observe(orca,dir,new Map(),prefs)
  assert.equal(await observe(orca,dir,sessions,prefs),1)
  assert.equal((await registerHere(s('bot',true),'제외',true,dir)).skipped,true)
  await register(s('bot',true),'보존할 업무',dir)
  const handlers=new Map(),settings=new Map(Object.entries(prefs))
  const stop=start({...orca,settings:{get:k=>settings.get(k),set:(k,v)=>settings.set(k,v)},events:{on(){}},panels:{post(){},handle:(k,fn)=>handlers.set(k,fn)}},{dir,run,enrich:()=>{}})
  try {
    const view=()=>handlers.get('board.view')({choose:true})
    assert.deepEqual((await view()).cards.map(c=>c.id),['real'])
    assert.deepEqual((await view()).choices.map(c=>c.id),['real'])
    await assert.rejects(handlers.get('board.group')({parent:'real',add:['bot'],remove:[]}))
    await handlers.get('board.settings')({value:{excludeBots:false}})
    const shown=await view()
    assert.equal(shown.cards.find(c=>c.id==='bot').title,'보존할 업무')
    assert.equal(shown.choices.length,3)
    const row=shown.cards.find(c=>c.id==='real')
    await handlers.get('board.remove')({items:[{id:row.id,version:row.version}]})
    assert.equal((await view()).choices.find(c=>c.id==='real').registered,false)
  } finally {stop()}
}))

test('terminal interrupt is bound to one active local pane and process, with no text or retries',async()=>{
  const a={...s('a'),status:'working',kind:'terminal'}
  const t={executionHostId:'local',connected:true,writable:true,orphaned:false,tabId:'p',leafId:'a',worktreeId:'ws',handle:'term_local',incarnationId:'A'}
  const orca={grantedCapabilities:['terminal:send']}
  bindTerminals(map(a),[t])
  assert.ok(a.stopToken)
  const sent=[]
  const run=async(...args)=>{if (args[1]==='list')return {terminals:[t]};sent.push(args);return {sent:true}}
  await assert.rejects(interrupt({},a,a.stopToken,run))
  await assert.rejects(interrupt(orca,a,'old',run))
  t.incarnationId='B'
  await assert.rejects(interrupt(orca,a,a.stopToken,run))
  t.incarnationId='A'
  t.executionHostId='remote'
  await assert.rejects(interrupt(orca,a,a.stopToken,run))
  t.executionHostId='local'
  await interrupt(orca,a,a.stopToken,run)
  assert.deepEqual(sent,[['terminal','send','--terminal','term_local','--interrupt']])
  const old=a.stopToken
  applyEvent(map(a),{paneKey:a.key,state:'working',stateStartedAt:100})
  await assert.rejects(interrupt(orca,a,old,run))
  assert.equal(sent.length,1)
})

test('chat cancel addresses a specific turn, respects settings and never exposes control details to UI',async()=>{
  const a={...s('a'),status:'working',stopToken:'example',control:{turnId:'turn-123',fence:10}}
  const orca={grantedCapabilities:['workspace:write','agent:read','workspace:read'],settings:{get:()=>true}}
  const calls=[]
  const connect=async allowed=>({read:async(method,params)=>{
    assert.equal(allowed(),true)
    calls.push(method)
    assert.equal(params.turnId,'turn-123')
    assert.equal(params.envelope.expectedRuntimeFence,10)
    assert.equal(params.envelope.sessionId,a.id)
    assert.equal(params.envelope.payloadFingerprint,cancelParams(a).envelope.payloadFingerprint)
    return {ok:true,value:{turnId:'turn-123',cancelled:true}}
  }})
  const card=cardFor({id:a.id,registered:1},a)
  assert.equal(card.control,undefined)
  assert.equal(card.stopToken,'example')
  await interrupt(orca,a,'example',undefined,undefined,connect)
  await assert.rejects(interrupt(orca,a,'stale',undefined,undefined,connect))
  await assert.rejects(interrupt({...orca,settings:{get:()=>false}},a,'example',undefined,undefined,connect))
  await assert.rejects(interrupt(orca,{...a,status:'done'},'example',undefined,undefined,connect))
  assert.deepEqual(calls,['agentSession.cancel'])
})
