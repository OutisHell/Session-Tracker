import { test, assert } from 'orca/testing'
import { inventory, cardFor, applyEvent, sortCards, worktreeKey } from './model.mjs'
import { openSession } from './navigation.mjs'
import { currentSession, summary } from '../skill/task-tracker/scripts/tasks.mjs'

const task = { id: 'a', version: 'v1', title: '업무', registered: 10 }
const raw = { hostId:'local', worktreeId:'ws', repo:'demo', agents:[
  { orcaSessionId:'a', paneKey:'structured-agent-session-a:1', state:'working',stateStartedAt:20, prompt:'do not persist',lastAssistantMessage:'do not persist' },
  { orcaSessionId:'b', paneKey:'p:2', state:'done',stateStartedAt:10 }
]}
const collect = () => inventory({worktrees:[raw]})
const item = () => collect().get('a')

test('working → waiting → confirmed → working, including a turn completed while hidden', () => {
  const inv = collect(), a = inv.get('a')
  assert.equal(cardFor(task,a).lane,'working')
  assert.ok(applyEvent(inv,{paneKey:a.key,workspaceId:'ws',state:'done',receivedAt:30}))
  assert.equal(cardFor(task,a).lane,'waiting')
  const done = {version:'v1',at:40}
  assert.equal(cardFor(task,a,done).lane,'complete')
  assert.equal(cardFor({...task,version:'v2'},a,done).lane,'waiting')
  assert.equal(cardFor(task,{...a,since:50},done).lane,'waiting')
  applyEvent(inv,{paneKey:a.key,state:'working',receivedAt:70})
  assert.equal(cardFor(task,a,done).lane,'working')
  assert.equal(applyEvent(inv,{paneKey:a.key,state:'done',receivedAt:65}),false)
  assert.equal(a.status,'working')
  assert.equal(inv.get('b').status,'done')
})

test('failures, approvals and disconnected sessions are not successful completions', () => {
  const inv = collect(), a = inv.get('a')
  applyEvent(inv,{paneKey:a.key,state:'done',receivedAt:21, mainAgent:{state:'done',outcome:'failure',stateStartedAt:21}})
  assert.equal(cardFor(task,a).status,'failed')
  const rows = ['done','blocked','failed'].map(status=>cardFor(task,{...a,status}))
  assert.deepEqual(rows.sort(sortCards).map(c=>c.status),['blocked','failed','done'])
  assert.equal(cardFor(task,undefined).canOpen,false)
  assert.equal(cardFor(task,undefined).lane,'waiting')
})

test('missing, remote, overlapping or ambiguous locations are not guessed', () => {
  assert.equal(inventory({worktrees:[{...raw,hostId:'remote'}]}).size,0)
  const duplicate = inventory({worktrees:[raw,raw]}).get('a')
  assert.equal(cardFor(task,duplicate).canOpen,false)
  assert.ok(!JSON.stringify(item()).includes('do not persist'))
  assert.throws(()=>inventory({truncated:true,worktrees:[]}))
})
test('normalizes a single short summary', () => {
  assert.equal(summary('  로그인\n테스트  '),'로그인 테스트')
  assert.throws(()=>summary(' '))
  assert.throws(()=>summary('x'.repeat(141)))
})
test('skill identifies local chats and exact terminal panes', async () => {
  const row = { orcaSessionId:'a',hostId:'local',kind:'terminal',worktreeId:'ws',paneKey:'p:2' }
  const chat = await currentSession({ORCA_AGENT_SESSION_ID:'a'}, async()=>({places:[row]}))
  assert.equal(chat.id,'a')
  const term = await currentSession({ORCA_TERMINAL_HANDLE:'term'},async cmd=>cmd==='terminal'?
    {terminals:[{handle:'term',tabId:'p',leafId:'2',worktreeId:'ws'}]}:{agents:[row]})
  assert.equal(term.id,'a')
  await assert.rejects(currentSession({ORCA_AGENT_SESSION_ID:'a'},async()=>({places:[row,row]})))
})

test('opens local chats at the workspace level via public host API without claiming tab focus', async () => {
  const calls = []
  const orca = {host:{call: async name=>{
    calls.push(name)
    return name==='workspace.list'?{workspaces:[{id:'ws',hostId:'local'}]}:{opened:true}
  }}}
  const res = await openSession(orca,item())
  assert.equal(res.exact,false)
  assert.equal(res.level,'info')
  assert.equal(res.message,'워크스페이스로 이동했어요. 현재 탭에는 다른 세션이 표시될 수 있어요.')
  assert.deepEqual(calls,['workspace.list','workspace.open'])
})
test('cached workspace lookup accepts either local ID and refuses conflicting matches',async()=>{
  const trees=[]
  inventory({worktrees:[{...raw,identity:{key:'stable'},agents:[]}]},trees)
  const target={id:'a',kind:'chat',workspaceOnly:trees[0].worktreeKey,hostWorkspaceKey:trees[0].hostWorkspaceKey}
  assert.equal(target.hostWorkspaceKey,worktreeKey('identity:stable'))
  const opens=[]
  let workspaces=[]
  const orca={host:{call:async(name,args)=>{
    if(name==='workspace.list')return {workspaces}
    opens.push(args.workspaceId)
    return {opened:true}
  }}}
  const local={id:'ws',hostId:'local'},alias={id:'identity:stable',hostId:'local'}
  workspaces=[local,{...alias,hostId:'runtime:other'}]
  await openSession(orca,target)
  workspaces=[alias]
  await openSession(orca,target)
  workspaces=[local,alias]
  await assert.rejects(openSession(orca,target))
  assert.deepEqual(opens,['ws','identity:stable'])
})
test('uses only the matching terminal handle', async () => {
  const run = async (cmd,verb,...args) => {
    if (verb==='list') return {terminals:[{worktreeId:'ws',tabId:'p',leafId:'2',handle:'correct'}]}
    assert.deepEqual([cmd,verb,...args],['terminal','switch','--terminal','correct'])
    return {navigated:true}
  }
  assert.deepEqual(await openSession({host:{}},collect().get('b'),undefined,run),{exact:true})
})

test('restores a sleeping workspace before selecting the same session in its new pane',async()=>{
  const switched=[]
  let awake=false, probes=0
  const host={call:async(name,{workspaceId})=>{
    if(name==='workspace.list') return {workspaces:[{id:'ws',hostId:'local'}]}
    assert.equal(workspaceId,'ws')
    awake=true
    return {opened:true}
  }}
  const run=async(cmd,verb,id,handle)=>{
    if(!awake) throw new Error('terminal suspended')
    if(cmd==='agent' && verb==='list'){
      return {agents:++probes===1?[]:[{orcaSessionId:'b',kind:'terminal',hostId:'local',worktreeId:'ws',paneKey:'new:3'}]}
    }
    if(verb==='list') return {terminals:[
      {worktreeId:'ws',tabId:'p',leafId:'2',handle:'reused'},
      {worktreeId:'ws',tabId:'new',leafId:'3',handle:'restored'}]}
    switched.push(handle)
    return {navigated:true}
  }
  assert.ok((await openSession({host},collect().get('b'),undefined,run)).exact)
  assert.deepEqual(switched,['restored'])
})

test('rechecks a failed workspace open and never switches an ambiguous restored terminal',async()=>{
  let attempts=0, switches=0
  const host={call:async name=>name==='workspace.list'?
    {workspaces:[{id:'ws',hostId:'local'}]}:{opened:++attempts===2}}
  const place={orcaSessionId:'b',kind:'terminal',hostId:'local',worktreeId:'ws',paneKey:'p:2'}
  const run=async(cmd,verb)=>{
    if(cmd==='agent') return {agents:[place,place]}
    if(verb==='switch') switches++
    return {terminals:attempts?[{worktreeId:'ws',tabId:'p',leafId:'2',handle:'unverified'}]:[]}
  }
  assert.equal((await openSession({host},collect().get('b'),undefined,run)).exact,false)
  assert.equal(attempts,2)
  assert.equal(switches,0)
})

test('a disconnected but non-orphaned handle needs a workspace wake before any switch',async()=>{
  let awake=false
  const switched=[]
  const host={call:async name=>{
    if(name==='workspace.list') return {workspaces:[{id:'ws',hostId:'local'}]}
    awake=true
    return {opened:true}
  }}
  const run=async(cmd,verb,flag,handle)=>{
    if(cmd==='agent') return {agents:[{orcaSessionId:'b',kind:'terminal',hostId:'local',worktreeId:'ws',paneKey:'p:2'}]}
    if(verb==='list') return {terminals:[{worktreeId:'ws',tabId:'p',leafId:'2',executionHostId:'local',
      handle:awake?'new':'old',connected:awake,orphaned:false}]}
    switched.push(handle)
    return {navigated:true}
  }
  assert.ok((await openSession({host},collect().get('b'),undefined,run)).exact)
  assert.deepEqual(switched,['new'])
})

test('a cancelled restore cannot focus a terminal or open another workspace',async()=>{
  const controller=new AbortController()
  let calls=0
  const host={call:async name=>{
    calls++
    if(name==='workspace.list') return {workspaces:[{id:'ws',hostId:'local'}]}
    controller.abort()
    return {opened:false}
  }}
  await assert.rejects(openSession({host},item(),controller.signal))
  assert.equal(calls,2)
})
