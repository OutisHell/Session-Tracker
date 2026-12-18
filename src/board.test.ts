import { test, assert } from 'orca/testing'
import { inventory, cardFor, applyEvent, sortCards } from './model.mjs'
import { selectChat, openSession } from './navigation.mjs'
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

test('opens the specific existing tab in a workspace and verifies its identity', async () => {
  const tabs = [{type:'agent-session',sessionId:'other',id:'wrong'},{type:'agent-session',sessionId:'a',id:'correct'}]
  let activeTabId = 'wrong'
  const read = async (op,params) => {
    if (op==='session.tabs.list') return {worktree:'ws',tabs,activeTabId}
    assert.equal(op,'session.tabs.activate')
    activeTabId = params.tabId
  }
  assert.ok(await selectChat(item(),read))
  assert.equal(activeTabId,'correct')
  tabs.push({...tabs[1],id:'ambiguous'})
  assert.equal(await selectChat(item(),read),false)
})
test('does not use the private adapter when disabled or claim an unverified jump', async () => {
  const calls = []
  const orca = {host:{call: async name=>{
    calls.push(name)
    return name==='workspace.list'?{workspaces:[{id:'ws',hostId:'local'}]}:{opened:true}
  }},settings:{get:async()=>false}}
  const res = await openSession(orca,item(),undefined,undefined,()=>{throw Error('unexpected')})
  assert.equal(res.exact,false)
  assert.deepEqual(calls,['workspace.list','workspace.open'])
})
test('uses only the matching terminal handle', async () => {
  const run = async (cmd,verb,...args) => {
    if (verb==='list') return {terminals:[{worktreeId:'ws',tabId:'p',leafId:'2',handle:'correct'}]}
    assert.deepEqual([cmd,verb,...args],['terminal','switch','--terminal','correct'])
    return {navigated:true}
  }
  assert.ok((await openSession({host:{}},collect().get('b'),undefined,run)).exact)
})
