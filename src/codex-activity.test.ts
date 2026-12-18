import { test, assert } from 'orca/testing'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, rm, writeFile, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { enrichSessions } from './session-info.mjs'
import { activityFor, inventory } from './model.mjs'

test('a hidden Codex child needs a recent unfinished turn, an exact parent and a registered card',async()=>{
  const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite')
  const dir=await mkdtemp(join(tmpdir(),'board-child-'))
  const folder=join(dir,'sessions','2026','12','16')
  const session='session-123', parent='parent-123', child='88888888-1111-2222-3333-444444444444'
  const file=join(folder,'rollout-2026-12-16T17-05-00-'+child+'.jsonl')
  const db=new DatabaseSync(join(dir,'agent-session-domain.db'))
  const state=new DatabaseSync(join(dir,'state_5.sqlite'))
  try {
    await mkdir(folder,{recursive:true})
    db.exec('CREATE TABLE agent_session_records(session_id TEXT,record_json TEXT)')
    db.prepare('INSERT INTO agent_session_records VALUES(?,?)').run(session,JSON.stringify({
      options:{model:'known'},location:{workspaceId:'ws',executionHostId:'local'},
      providerHandleChain:[{handle:{threadId:parent}}]}))
    state.exec('CREATE TABLE threads(id TEXT,model TEXT,reasoning_effort TEXT,rollout_path TEXT,source TEXT,archived INTEGER,updated_at_ms INTEGER); CREATE TABLE thread_spawn_edges(parent_thread_id TEXT,child_thread_id TEXT,status TEXT)')
    const source=id=>JSON.stringify({subagent:{thread_spawn:{parent_thread_id:id}}})
    state.prepare("INSERT INTO threads VALUES(?,NULL,NULL,?,?,0,?)").run(child,file,source(parent),Date.now())
    state.prepare("INSERT INTO thread_spawn_edges VALUES(?,?,'open')").run(parent,child)
    function read({tracked=true,raw={}}={}) {
      const sessions=inventory({worktrees:[{hostId:'local',worktreeId:'ws',agents:[{
        orcaSessionId:session,agentType:'codex',paneKey:'structured-agent-session-test:1',
        state:'done',children:[],subagentObservation:'live',...raw}]}]})
      enrichSessions(sessions,{profile:dir,codexHome:dir,tracked:new Set(tracked?[session]:[])})
      return sessions.get(session)
    }
    const event=type=>JSON.stringify({timestamp:new Date().toISOString(),type:'event_msg',payload:{type,turn_id:'turn-1'}})+'\n'
    const started=event('task_started')
    await writeFile(file,started)
    assert.equal(read().internalRunning,1)
    assert.equal(read().model,'known')
    assert.equal(activityFor(read()).status,'working')
    assert.equal(read({tracked:false}).internalRunning,0)
    assert.equal(activityFor(read({raw:{state:'waiting',toolName:'collaboration.wait_agent'}})).status,'working')
    assert.equal(activityFor(read({raw:{state:'waiting'}})).status,'waiting')
    assert.equal(read({raw:{children:[{kind:'agent',state:'working'}]}}).internalRunning,1)
    for (const end of ['task_complete','turn_aborted','task_failed','shutdown_complete']) {
      await writeFile(file,started+event(end)+JSON.stringify({type:'response_item',payload:{type:'task_started'}})+'\n')
      assert.equal(read().internalRunning,0)
    }
    await writeFile(file,started)
    await utimes(file,new Date(0),new Date(0))
    assert.equal(read().internalRunning,0)
    await writeFile(file,started)
    state.prepare('UPDATE threads SET source=?').run(source('other'))
    assert.equal(read().internalRunning,0)
    state.prepare('UPDATE threads SET source=?').run(source(parent))
    state.exec("UPDATE thread_spawn_edges SET status='closed'")
    assert.equal(read().internalRunning,0)
    state.exec("UPDATE thread_spawn_edges SET status='open'")
    const outside=join(dir,'rollout-'+child+'.jsonl')
    await writeFile(outside,started)
    state.prepare('UPDATE threads SET rollout_path=?').run(outside)
    assert.equal(read().internalRunning,0)
  } finally { db.close();state.close();await rm(dir,{recursive:true,force:true}) }
})
