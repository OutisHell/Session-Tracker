import {test,assert} from 'orca/testing'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {start} from './worker.mjs'
import {register} from '../skill/task-tracker/scripts/tasks.mjs'

test('cached board remains responsive during refresh and skips unrelated terminal scans',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'board-responsive-'))
  const methods=new Map(),storage=new Map()
  let scans=0,gets=0,release,entered,delay=false
  const gate=new Promise(resolve=>{release=resolve})
  const started=new Promise(resolve=>{entered=resolve})
  const agent={orcaSessionId:'a',paneKey:'structured-agent-session-a',state:'done',stateStartedAt:1}
  const other={orcaSessionId:'b',paneKey:'t:b',state:'working',stateStartedAt:2}
  const host={grantedCapabilities:['terminal:send'],events:{on(){}},panels:{handle:(k,f)=>methods.set(k,f),post(){}},
    host:{call:async (name,args)=>{
      if(name==='workspace.list')return {workspaces:[{id:'identity:current',hostId:'local'}]}
      assert.equal(args.workspaceId,'identity:current')
      return {opened:true}
    }},
    storage:{get:k=>{gets++;return storage.get(k)},set:(k,v)=>storage.set(k,v),delete:k=>storage.delete(k)}}
  const run=async cmd=>{
    if(cmd==='terminal') {scans++;return {terminals:[]}}
    if(delay) {entered();await gate}
    return {worktrees:[{hostId:'local',worktreeId:'work',address:{worktree:'identity:current'},agents:[agent,other]}]}
  }
  const a=await register({id:'a'},'Tracked chat',dir)
  const off=start(host,{dir,run,enrich:()=>{},monitor:async()=>{}})
  let refreshing
  t.after(async()=>{release();await refreshing;off();await rm(dir,{recursive:true,force:true})})
  const view=input=>methods.get('board.view')(input)
  await view({})
  assert.equal(scans,0)
  gets=0
  await view({})
  assert.equal(gets,0)
  await methods.get('board.action')({id:a.id,version:a.version,action:'pin'})
  assert.equal((await view({})).cards[0].pinned,true)
  delay=true
  refreshing=view({force:true})
  await started
  const previous=await Promise.race([view({background:true}),new Promise(r=>setTimeout(()=>r(null),400))])
  assert.ok(previous,'a read must not block on an in-flight Orca refresh')
  assert.equal(previous.cards[0].status,'done')
  const open=methods.get('board.action')({id:a.id,version:a.version,action:'open'})
  const jump=await Promise.race([open,new Promise(r=>setTimeout(()=>r(null),1200))])
  assert.ok(jump && !jump.exact,'a pending background scan must not prevent opening a verified workspace')
  assert.equal(jump.level,'info')
  agent.state='working'
  agent.stateStartedAt=Date.now()
  release()
  assert.equal((await refreshing).cards[0].status,'working')
  await register({id:'b'},'Tracked terminal',dir)
  await view({force:true})
  assert.equal(scans,1)
})
