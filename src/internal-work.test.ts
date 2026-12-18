import { test, assert } from 'orca/testing'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { inventory, applyEvent, cardFor, groupCards } from './model.mjs'
import { start } from './worker.mjs'
import { register, readTasks } from '../skill/task-tracker/scripts/tasks.mjs'

const task={id:'a',title:'본 업무',version:'v',registered:1}
const worker={kind:'agent',handle:{id:'worker-1'},state:'working',description:'private child description'}
const raw=(fields={})=>({orcaSessionId:'a',paneKey:'structured-agent-session-a:1',
  mainAgent:{state:'done',stateStartedAt:10},state:'done',stateStartedAt:10,
  children:[worker],subagentObservation:'live',...fields})
const snapshot=(...agents)=>({worktrees:[{hostId:'local',worktreeId:'ws',agents}]})
const view=(fields={})=>cardFor(task,inventory(snapshot(raw(fields))).get('a'))

test('native internal work keeps only the main card running without a main interrupt target',()=>{
  const sessions=inventory(snapshot(raw({state:'working',children:[worker,
    {...worker,handle:{id:'worker-2'}},{kind:'command',state:'working'}],
    subagents:[{id:'worker-1',state:'working'}]})))
  assert.equal(sessions.size,1)
  const card=cardFor(task,sessions.get('a'))
  assert.equal(card.lane,'working')
  assert.equal(card.mainStatus,'done')
  assert.equal(card.stopToken,'')
  assert.equal(card.internalRunning,2)
  assert.match(card.reason,/내부 작업 중 2개/)
  assert.equal(JSON.stringify([...sessions.values()]).includes(worker.description),false)
  const done={version:'v',at:11}
  assert.equal(cardFor(task,sessions.get('a'),done).lane,'working')
  assert.equal(cardFor(task,sessions.get('a'),done,false).lane,'complete')
})

test('terminal subagents, combined-only reports and explicit agent waits are distinguished from user input',()=>{
  const terminal=view({paneKey:'p:2',children:undefined,subagents:[{id:'t',state:'working'},{id:'old',state:'idle'}]})
  assert.equal(terminal.lane,'working')
  assert.equal(terminal.internalRunning,1)
  assert.equal(view({children:undefined,subagentObservation:undefined,state:'working'}).lane,'working')
  const waiting={state:'waiting',mainAgent:{state:'waiting',stateStartedAt:10}}
  assert.equal(view({...waiting,toolName:'wait_agent'}).lane,'working')
  assert.equal(view({state:'waiting',toolName:'wait_agent'}).lane,'working')
  assert.equal(view({state:'blocked',toolName:'wait_agent'}).lane,'waiting')
  assert.equal(view({...waiting,toolName:'request_user_input_async'}).lane,'waiting')
  assert.equal(view({mainAgent:{state:'blocked'}}).lane,'waiting')
  const human=view({children:[worker,{...worker,handle:{id:'b'},state:'waiting'}]})
  assert.equal(human.status,'waiting')
  assert.equal(human.busy,true)
  assert.match(human.reason,/확인 필요/)
})

test('stale children, completed work and background commands never fabricate running agents',()=>{
  for(const data of [
    {children:[]},{children:[{kind:'agent',state:'done'}]},
    {children:[{kind:'command',state:'working'}],state:'working',workingMode:'monitoring'},
    {children:[],subagents:[{state:'idle'},{state:'unverifiable'}]},
    {state:'working',subagentObservation:'unverifiable'}
  ]) {
    const c=view(data)
    assert.equal(c.internalRunning,0)
    assert.equal(c.lane,'waiting')
    assert.equal(c.busy,false)
  }
})

test('a main-only event preserves a live child until the next snapshot, including within a manual group',()=>{
  const root=raw({orcaSessionId:'b',paneKey:'p:b',children:[]})
  const sessions=inventory(snapshot(root,raw()))
  applyEvent(sessions,{paneKey:raw().paneKey,state:'done',receivedAt:20})
  const rows=inv=>groupCards([{...task,id:'b'},task],inv,new Map([['a',{id:'a',parent:'b',at:1}]]),new Map())
  const active=rows(sessions)
  assert.equal(active.length,1)
  assert.equal(active[0].lane,'working')
  assert.equal(active[0].children.length,1)
  assert.equal(active[0].children[0].mainStatus,'done')
  const settled=rows(inventory(snapshot(root,raw({children:[]}))))
  assert.equal(settled[0].lane,'waiting')
  assert.equal(settled[0].children[0].reason,'응답 종료')
})

test('worker blocks completion while an internal agent runs, then releases it without registering another card',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'board-internal-'))
  const methods=new Map(), store=new Map()
  const actor=raw()
  const orca={events:{on(){}},panels:{handle:(k,fn)=>methods.set(k,fn),post(){}},
    storage:{get:k=>store.get(k),set:(k,v)=>store.set(k,v),delete:k=>store.delete(k)}}
  const main=await register({id:'a'},'본 업무',dir)
  const stop=start(orca,{dir,run:async()=>snapshot(actor),enrich:()=>{}})
  const read=()=>methods.get('board.view')({choose:true})
  const finish=()=>methods.get('board.action')({action:'complete',id:'a',version:main.version})
  try {
    const active=await read()
    assert.equal(active.choices.length,1)
    assert.equal(active.cards[0].lane,'working')
    await assert.rejects(finish(),/진행 중/)
    actor.children=[]
    assert.equal((await read()).cards[0].lane,'waiting')
    await finish()
    assert.equal((await read()).cards[0].lane,'complete')
    assert.equal((await readTasks(dir)).tasks.length,1)
  } finally {stop();await rm(dir,{recursive:true,force:true})}
})
