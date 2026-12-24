import {test,assert} from 'orca/testing'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {start} from './worker.mjs'
import {readTasks,register} from '../skill/task-tracker/scripts/tasks.mjs'

async function setup(t) {
  const dir=await mkdtemp(join(tmpdir(),'tracker-remote-'))
  const handlers=new Map(),store=new Map(),calls=[],localCalls=[]
  const options={down:false,reply:'',runtime:'A',block:null,opened:true,hostId:'runtime:mac'}
  const opens=[]
  const host={grantedCapabilities:['terminal:send','agent:read','workspace:read','workspace:write'],events:{on(){}},panels:{handle:(k,fn)=>handlers.set(k,fn),post(){}},
    host:{call:async (method,params)=>{
      if (method==='workspace.list') return {workspaces:[{id:'ws',hostId:'local'},{id:'ws',hostId:options.hostId}]}
      if (method==='workspace.open') { opens.push(params.workspaceId); return {opened:options.opened} }
      throw new Error('Unexpected host method '+method)
    }},
    storage:{get:k=>store.get(k),set:(k,v)=>store.set(k,v),delete:k=>store.delete(k)},
    settings:{get:k=>k==='excludeBots'?true:undefined}}
  const chat={orcaSessionId:'same',state:'done',stateStartedAt:1,paneKey:'structured-agent-session-same:leaf',displayName:'Remote chat'}
  const term={orcaSessionId:'shell',state:'done',stateStartedAt:3,paneKey:'tab:pane',displayName:'Remote terminal'}
  const tree={hostId:'local',worktreeId:'ws',repoId:'repo',repo:'Atlas',displayName:'dev'}
  const local={...tree,agents:[{...chat,displayName:'Local chat'}]}
  const mac={...tree,environment:{id:'mac'},address:{environment:'mac',worktree:'id:ws'},agents:[chat,term]}
  const remoteRun=async (id,...args)=>{
    calls.push([id,...args])
    if (args[0]==='environment') return {environments:[{id:'mac',name:'Mac',runtimeId:options.runtime,endpoints:['secret']},{id:'other',name:'Other',runtimeId:'B'}]}
    assert.equal(id,'mac')
    if(args[0]==='host')return {machineName:'MacBook'}
    if(args[0]==='worktree' && args[1]==='ps'){
      if (options.block) await options.block
      if (options.down) throw new Error('offline')
      return {worktrees:[mac,{...mac,bot:true,worktreeId:'bot',agents:[{...chat,orcaSessionId:'bot1'}]},
        {...mac,environment:{id:'other'},agents:[{...chat,orcaSessionId:'wrong'}]}]}
    }
    if(args[0]==='terminal' && args[1]==='list')return {terminals:[{worktreeId:'ws',tabId:'tab',leafId:'pane',executionHostId:'local',connected:true,writable:true,handle:'term_mac',incarnationId:'x'}]}
    if(args[0]==='terminal' && args[1]==='switch')return {navigated:true}
    if(args[1]==='send')return {requestId:'receipt'}
    if(args[1]==='read')return {entries:[{role:'user',text:'Untrusted'},{role:'assistant',text:options.reply}]}
    if(args[1]==='activate')return {}
    throw new Error('Unexpected operation')
  }
  const run=async(...args)=>{localCalls.push(args);return {worktrees:[local]}}
  await register({id:'same'},'Local chat',dir)
  const boot=()=>start(host,{dir,run,remoteRun,enrich:()=>{},monitor:async()=>{}})
  let off=boot()
  t.after(async()=>{off();await rm(dir,{recursive:true,force:true})})
  const call=(name,data={})=>handlers.get('board.'+name)(data)
  const view=()=>call('view',{catalog:true})
  const list=()=>call('remotes')
  const select=async value=>call('remotes',{enabled:value})
  const refresh=()=>call('remotes',{refresh:true})
  const action=(c,action)=>call('action',{id:c.id,version:c.version,action})
  await view()
  const server=(await list()).servers[0]
  return {call,view,list,select,action,refresh,server,dir,chat,term,mac,calls,localCalls,options,opens,host,reboot:()=>{off();off=boot()}}
}

test('paired sources are opt-in, isolated from local IDs, filter bots and never block the local board',async t=>{
  const f=await setup(t)
  assert.equal((await f.view()).cards.length,1)
  assert.equal(JSON.stringify(await f.list()).includes('secret'),false)
  await assert.rejects(f.select(['not-paired']))
  await f.select([f.server.key])
  await f.refresh()
  const result=await f.view()
  assert.equal(result.cards.length,3)
  assert.equal(result.cards.filter(c=>!!c.remote).length,2)
  assert.equal(result.worktrees.length,2)
  assert.notEqual(result.worktrees[0].projectKey,result.worktrees[1].projectKey)
  const card=result.cards.find(c=>c.title==='Remote chat')
  assert.ok(card.remote && card.id!=='same')
  assert.equal((await readTasks(f.dir)).tasks.length,3)
  assert.equal(result.choices.filter(c=>c.remote).length,2)
  // Orca rejects the entire panel response if any nested property is undefined.
  assert.deepEqual(result.choices,JSON.parse(JSON.stringify(result.choices)))
  assert.ok(result.choices.every(c=>c.model==='' && c.effort===''))
  assert.ok(!f.calls.some(c=>c[0]==='other'))
  assert.ok(!f.calls.some(c=>c[2]==='read'||c[2]==='send'))
  await assert.rejects(f.action(card,'stop'))
  let release
  f.options.block=new Promise(r=>{release=r})
  const pending=f.refresh()
  try {
    const v=await Promise.race([f.view(),new Promise(r=>setTimeout(()=>r(null),450))])
    assert.ok(v)
  } finally {release();await pending}
  f.options.down=true
  await f.refresh()
  const lost=(await f.view()).cards.find(c=>c.id===card.id)
  assert.ok(lost.remote && lost.offline && !lost.canOpen)
  f.options.down=false
  f.chat.state='working';f.chat.stateStartedAt=Date.now()
  await f.refresh()
  assert.equal((await f.view()).cards.find(c=>c.id===card.id).lane,'working')
  await f.select([])
  assert.equal((await f.view()).cards.length,1)
  assert.equal((await readTasks(f.dir)).tasks.length,3)
  f.reboot()
  assert.equal((await f.view()).cards.length,1)
})

test('remote jumps open the paired workspace on this desktop via public host API, never the other computer’s window',async t=>{
  const f=await setup(t)
  await f.select([f.server.key])
  await f.refresh()
  const {cards}=await f.view()
  const term=cards.find(c=>c.remote && c.kind==='terminal')
  const chat=cards.find(c=>c.remote && c.kind==='chat')
  assert.equal((await f.action(term,'open')).exact,false)
  assert.equal((await f.action(chat,'open')).exact,false)
  assert.deepEqual(f.opens,['ws','ws'])
  f.options.opened=false
  await assert.rejects(f.action(term,'open'))
  assert.deepEqual(f.opens,['ws','ws','ws','ws']) // One retry on the same paired workspace.
  f.host.grantedCapabilities=f.host.grantedCapabilities.filter(x=>x!=='workspace:write')
  f.options.opened=true
  await assert.rejects(f.action(chat,'open'))
  assert.equal(f.opens.length,4)
  assert.ok(!f.calls.some(c=>c[2]==='switch'||c[2]==='activate'||c[2]==='send'))
})

test('a wrong host, invalid terminal key or changed chat cannot confirm a jump',async t=>{
  const f=await setup(t)
  await f.select([f.server.key])
  await f.refresh()
  const {cards}=await f.view()
  const term=cards.find(c=>c.remote && c.kind==='terminal')
  const chat=cards.find(c=>c.remote && c.kind==='chat')
  f.options.hostId='runtime:other'
  await assert.rejects(f.action(term,'open'))
  f.options.hostId='runtime:mac'
  f.term.paneKey='invalid'
  f.chat.paneKey='structured-agent-session-other:leaf'
  await assert.rejects(f.action(term,'open'))
  await assert.rejects(f.action(chat,'open'))
  assert.equal(f.opens.length,0)
  assert.ok(!f.calls.some(c=>c[2]==='switch'||c[2]==='activate'))
})

test('unchanged polls are silent and a different runtime at the same address never receives a request',async t=>{
  const f=await setup(t)
  await f.select([f.server.key])
  await f.refresh()
  const first=await f.view()
  await f.refresh()
  assert.equal((await f.view()).revision,first.revision)
  const count=f.calls.filter(c=>c[0]==='mac').length
  f.options.runtime='replacement'
  await f.refresh()
  const card=(await f.view()).cards.find(c=>c.remote)
  assert.ok(card.offline)
  await assert.rejects(f.action(card,'open'))
  assert.equal(f.calls.filter(c=>c[0]==='mac').length,count)
})

test('remote completion only accepts a matching response from the paired session and preserves the completed lane',async t=>{
  const f=await setup(t)
  await f.select([f.server.key])
  await f.refresh()
  const card=(await f.view()).cards.find(c=>c.title==='Remote chat')
  await f.action(card,'complete')
  const send=f.calls.find(c=>c[1]==='agent'&&c[2]==='send')
  assert.deepEqual(send.slice(0,4),['mac','agent','send','same'])
  const marker=send[4].match(/BOARD_REPORT_[\da-f-]{36}/)[0]
  assert.ok(!send[4].includes('report.mjs'))
  f.options.reply='BOARD_REPORT_other mismatch'
  f.chat.stateStartedAt=Date.now()+1
  await f.refresh()
  assert.equal((await f.view()).cards.find(c=>c.id===card.id).report,'pending')
  f.options.reply=marker+' Fixed filtering.'
  await f.refresh()
  const c=(await f.view()).cards.find(c=>c.id===card.id)
  assert.equal(c.report,'saved')
  assert.equal(c.lane,'complete')
  const h=await f.call('history',{id:c.id,version:c.version})
  assert.equal(h.entries.find(e=>e.summary).summary,'Fixed filtering.')
  assert.ok(!f.localCalls.some(c=>c[1]==='send'||c[1]==='read'))
  const terminal=(await f.view()).cards.find(c=>c.title==='Remote terminal')
  await f.action(terminal,'complete')
  assert.ok(f.calls.some(c=>c[0]==='mac'&&c[1]==='orchestration'&&c[2]==='send'&&c[4]==='term_mac'))
})
