import { test, assert } from 'orca/testing'
import { createRequire } from 'node:module'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { start } from './worker.mjs'
import { register } from '../skill/task-tracker/scripts/tasks.mjs'
import { createBackgroundMonitor, launchCandidates, verifiedLaunch } from './background-work.mjs'

const cwd='C:\\Projects\\one'
const job={started:100000,duration:8050,cwd,
  command:'powershell.exe -Command \'$node=(Get-Command node).Source;$job=Start-Process -FilePath $node -WorkingDirectory (Get-Location).Path -ArgumentList \'"\'_local/data/collect.mjs\',\'continue\' -WindowStyle Hidden -RedirectStandardOutput "$log.log" -RedirectStandardError "$log.err" -PassThru; $job.Id;Start-Sleep -Seconds 6;$job.Refresh();$job.HasExited\'',
  output:'112 something 12\r\n5324\r\nFalse\r\n{"count":22}\r\n'}
const live={pid:5324,name:'node.exe',started:102000,command:'"C:\\Apps\\node.exe" _local/data/collect.mjs continue'}
const session={id:'test-ac',key:'test',kind:'chat',status:'done',worktreeId:'ws',path:'C:/Projects/one',since:109000}

test('only a returned PID with the matching launch time, executable and script proves detached work',()=>{
  const candidates=launchCandidates(job,session)
  assert.equal(candidates.length,1)
  const launched=candidates[0]
  assert.ok(verifiedLaunch(launched,live))
  for (const mismatch of [{started:160000},{started:90000},{pid:5325},{name:'python.exe'},
    {command:'"C:\\Apps\\node.exe" _local/other/collect.mjs continue'},
    {command:'node _local/data/collect.mjs.bak'}]) {
    assert.ok(!verifiedLaunch(launched,{...live,...mismatch}))
  }
  for(const patch of [{cwd:'C:\\Elsewhere'},{command:'Get-Process -Id 5324'},
    {command:job.command.replace('-PassThru','')},{output:'5324 items processed'},{output:'no pid'}]) {
    assert.equal(launchCandidates({...job,...patch},session).length,0)
  }
})

test('a verified process outlives a finished Orca turn, blocks completion and releases it when it exits',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'board-detached-'))
  const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite')
  const db=new DatabaseSync(join(dir,'agent-session-domain.db'))
  db.exec("CREATE TABLE journal_chat_state(session_id TEXT,workspace_id TEXT,epoch TEXT); CREATE TABLE journal_items(session_id TEXT,epoch TEXT,ordinal INTEGER,root INTEGER,kind TEXT,lifecycle_state TEXT,payload_json TEXT);")
  db.prepare('INSERT INTO journal_chat_state VALUES(?,?,?)').run(session.id,session.worktreeId,'now')
  const insert=db.prepare('INSERT INTO journal_items VALUES(?,?,?,1,?,?,?)')
  for (const [i,epoch] of ['now','old'].entries()) insert.run(session.id,epoch,i+1,'tool-call','completed',JSON.stringify({
    observedAt:job.started,body:{name:'shell',durationMs:job.duration,input:{cwd,command:job.command},
      output:{head:i?'9876':job.output}}}))
  db.close()
  const methods=new Map(),storage=new Map()
  const host={panels:{handle:(k,f)=>methods.set(k,f),post(){}},events:{on(){}},
    storage:{get:k=>storage.get(k),set:(k,v)=>storage.set(k,v),delete:k=>storage.delete(k)}}
  const raw={orcaSessionId:session.id,paneKey:'structured-agent-session-test:1',state:'done',stateStartedAt:109000,
    subagentObservation:'live',children:[],mainAgent:{state:'done',outcome:'success',stateStartedAt:109000}}
  const run=async()=>({worktrees:[{worktreeId:'ws',hostId:'local',path:session.path,agents:[raw]}]})
  let running=[live]
  const probes=[]
  const monitor=createBackgroundMonitor({profile:dir,platform:'win32',probe:async ids=>{probes.push(ids);return running}})
  const task=await register(session,'수집 진행',dir)
  const off=start(host,{dir,run,enrich:()=>{},monitor})
  const read=async()=>(await methods.get('board.view')({force:true})).cards[0]
  const complete=()=>methods.get('board.action')({action:'complete',id:task.id,version:task.version})
  try {
    const card=await read()
    assert.equal(card.lane,'working')
    assert.match(card.reason,/백그라운드/)
    assert.equal(card.internalRunning,0)
    assert.equal(card.mainStatus,'done')
    assert.equal(card.backgroundRunning,1)
    assert.equal(card.stopToken,'')
    assert.doesNotMatch(JSON.stringify(card),/5324|collect\.mjs|Start-Process|count":22/)
    assert.deepEqual(probes[0],[5324])
    await assert.rejects(complete(),/진행 중/)
    running=null
    const uncertain=await read()
    assert.equal(uncertain.reason,'백그라운드 확인 불가')
    assert.ok(uncertain.busy)
    await assert.rejects(complete(),/진행 중/)
    running=[live]
    assert.equal((await read()).lane,'working')
    running=[]
    assert.equal((await read()).lane,'waiting')
    await complete()
    assert.equal((await read()).lane,'complete')
  } finally {off();await rm(dir,{recursive:true,force:true})}
})
