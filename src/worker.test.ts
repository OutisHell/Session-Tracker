import { test, assert } from 'orca/testing'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { start } from './worker.mjs'
import { register, readTasks } from '../skill/task-tracker/scripts/tasks.mjs'
import { readIndex } from '../skill/task-tracker/scripts/registry.mjs'
import { createRequire } from 'node:module'
import { savedWorkspaces } from './session-info.mjs'

test('pre-upgrade cards can recover a unique local workspace from Orca metadata only',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'board-legacy-location-'))
  const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite')
  const db=new DatabaseSync(join(dir,'agent-session-domain.db'))
  db.exec('CREATE TABLE agent_session_records(session_id TEXT,record_json TEXT)')
  const insert=db.prepare('INSERT INTO agent_session_records VALUES(?,?)')
  for (const [id,workspaceId,executionHostId] of [
    ['known','private/old','local'],['remote','private/old','runtime:other'],
    ['gone','private/deleted','local'],['multiple','private/old','local'],['multiple','private/other','local']
  ]) insert.run(id,JSON.stringify({location:{executionHostId,workspaceId}}))
  db.close()
  const methods=new Map(),storage=new Map()
  const host={events:{on(){}},panels:{handle:(k,f)=>methods.set(k,f),post(){}},
    storage:{get:k=>storage.get(k),set:(k,v)=>storage.set(k,v),delete:k=>storage.delete(k)}}
  const run=async()=>({worktrees:[{hostId:'local',worktreeId:'private/old',displayName:'dev',agents:[]}]})
  let probes=0
  for (const id of ['known','remote','gone','multiple','no-history'])
    await register({id,workspace:'dev'},'Stored task',dir)
  const off=start(host,{dir,run,enrich:()=>{},lookupWorkspaces:ids=>{probes++;return savedWorkspaces(ids,dir)}})
  try {
    for (let i=0;i<2;i++) {
      const {cards}=await methods.get('board.view')({force:true})
      assert.deepEqual(cards.filter(c=>c.canOpenWorkspace).map(c=>c.id),['known'])
      assert.equal(JSON.stringify([cards,...storage]).includes('private/'),false)
    }
    assert.equal(probes,1)
  } finally {off();await rm(dir,{recursive:true,force:true})}
})

test('a stale board can open only the last verified local workspace while the session is absent',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'board-wake-'))
  const methods=new Map(), storage=new Map(), opened=[]
  const tree={hostId:'local',worktreeId:'private/path/sleeping',repoId:'project',displayName:'dev',address:{worktree:'identity:stable'},
    agents:[{orcaSessionId:'old',paneKey:'structured-agent-session-old:1',state:'done'}]}
  let failed=false, worktrees=[tree]
  const host={events:{on(){}},panels:{handle:(k,f)=>methods.set(k,f),post(){}},
    storage:{get:k=>storage.get(k),set:(k,v)=>storage.set(k,v),delete:k=>storage.delete(k)},
    host:{call:async(name,args)=>{
      if(name==='workspace.list') return {workspaces:[{id:'identity:stable',hostId:'local'},{id:'other',hostId:'local'}]}
      opened.push(args.workspaceId)
      return {opened:true}
    }}}
  const boot=()=>start(host,{dir,run:async cmd=>{
    if(failed || cmd!=='worktree') throw new Error('offline')
    return {worktrees}
  },enrich:()=>{}})
  let off=boot()
  const view=()=>methods.get('board.view')({force:true})
  try {
    await view()
    const task=await register({id:'old'},'Reopen workspace',dir)
    const open=()=>methods.get('board.action')({...task,action:'open'})
    assert.ok((await view()).cards[0].canOpen)
    failed=true
    assert.ok((await view()).warning)
    assert.equal((await open()).exact,false)
    failed=false
    tree.agents=[]
    off();off=boot()
    const card=(await view()).cards[0]
    assert.ok(card.canOpenWorkspace && !card.canOpen)
    assert.ok(!JSON.stringify([...storage]).includes('private/path'))
    assert.ok(!JSON.stringify([...storage]).includes('identity:stable'))
    assert.equal((await open()).exact,false)
    worktrees=[{...tree,worktreeId:'other'}]
    assert.ok(!(await view()).cards[0].canOpenWorkspace)
    await assert.rejects(open())
    assert.deepEqual(opened,['identity:stable','identity:stable'])
  } finally {off();await rm(dir,{recursive:true,force:true})}
})

test('hold is distinct from completion, follows an edited group and yields to live work',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'board-hold-'))
  const methods=new Map(), storage=new Map()
  const host={events:{on(){}},panels:{handle:(k,f)=>methods.set(k,f),post(){}},
    storage:{get:k=>storage.get(k),set:(k,v)=>storage.set(k,v),delete:k=>storage.delete(k)}}
  const agents=['root','child'].map(id=>({orcaSessionId:id,paneKey:'t:'+id,state:'done',stateStartedAt:1}))
  const tree={hostId:'local',worktreeId:'ws',agents}
  const boot=()=>start(host,{dir,run:async()=>({worktrees:[tree]}),enrich:()=>{}})
  const view=async()=>(await methods.get('board.view')({force:true})).cards
  const root=async()=>(await view()).find(c=>c.id==='root')
  const act=(t,action,title)=>methods.get('board.action')({id:t.id,version:t.version,action,title})
  let off=boot()
  try {
    await view()
    let a=await register({id:'root'},'나중에 할 일',dir,'title')
    const b=await register({id:'child'},'하위 업무',dir)
    await act(a,'hold')
    off();off=boot()
    assert.equal((await root()).lane,'held')
    assert.ok(!(await readIndex(dir)).done.has(a.id))
    tree.agents=[]
    assert.equal((await root()).lane,'held')
    tree.agents=agents
    await act(a,'edit','업무 설명 수정')
    await assert.rejects(act(a,'unhold'),/바뀌/)
    a=await root()
    assert.equal(a.lane,'held')
    await act(a,'unhold')
    assert.equal((await root()).lane,'waiting')
    await methods.get('board.group')({parent:a.id,add:[b.id],remove:[]})
    await assert.rejects(act(b,'hold'),/총괄/)
    await act(a,'hold')
    assert.equal((await root()).lane,'held')
    assert.equal((await root()).children.length,1)
    agents[1].subagentObservation='live'
    agents[1].subagents=[{id:'internal',state:'working'}]
    assert.equal((await root()).lane,'working')
    agents[1].subagents=[]
    assert.equal((await root()).lane,'waiting')
    await act(a,'hold')
    agents[1].state='working'
    assert.equal((await root()).lane,'working')
    await assert.rejects(act(a,'hold'),/진행 중/)
    agents[1].state='done'
    agents[1].stateStartedAt=Date.now()+1
    assert.equal((await root()).lane,'waiting')
    await new Promise(resolve=>setTimeout(resolve,5))
    await act(a,'hold')
    await act(a,'complete')
    assert.equal((await root()).lane,'complete')
    await act(a,'reopen')
    assert.equal((await root()).lane,'waiting')
    await act(a,'hold')
    await methods.get('board.remove')({items:[{id:a.id,version:a.version}]})
    assert.equal(storage.has('held-root'),false)
    assert.equal((await view())[0].id,b.id)
  } finally {off();await rm(dir,{recursive:true,force:true})}
})

test('one worker follows local workspaces including empty trees, isolates equal names and refreshes without a panel',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'board-workspaces-'))
  const methods=new Map(), events=new Map(), storage=new Map()
  const host={events:{on:(k,f)=>events.set(k,f)},panels:{handle:(k,f)=>methods.set(k,f),post(){}},
    storage:{get:k=>storage.get(k),set:(k,v)=>storage.set(k,v),delete:k=>storage.delete(k)},
    settings:{get:key=>key==='excludeBots'?true:undefined}}
  const workspace=(n,fields={})=>({hostId:'local',worktreeId:'private/path/'+n,repoId:'repo-'+n,repo:'same',
    displayName:'dev',agents:[],...fields})
  const trees=[workspace(1),workspace(2),workspace(3,{hostId:'ssh'}),workspace(4,{isArchived:true}),workspace(5,{bot:true})]
  const run=async()=>({worktrees:trees})
  const off=start(host,{dir,run,enrich:()=>{}})
  const view=(input={})=>methods.get('board.view')(input)
  const settle=async check=>{
    const end=Date.now()+4000
    while(!await check()) {
      if (Date.now()>end) throw new Error('workspace change not observed')
      await new Promise(r=>setTimeout(r,60))
    }
  }
  try {
    const initial=await view({choose:true})
    assert.equal(initial.worktrees.length,2)
    assert.notEqual(initial.worktrees[0].projectKey,initial.worktrees[1].projectKey)
    assert.equal(JSON.stringify(initial.worktrees).includes('private/path'),false)
    assert.equal(initial.cards.length,0)
    trees.push(workspace(6,{repoId:'repo-1',displayName:'new-tree'}))
    events.get('workspace.created')({workspaceId:trees.at(-1).worktreeId})
    await settle(async()=> (await view({catalog:true})).worktrees.length===3)
    trees.at(-1).agents=[{orcaSessionId:'live',paneKey:'p:1',state:'working',displayName:'새 업무',stateStartedAt:15}]
    events.get('workspace.changed')({context:{workspaceId:trees.at(-1).worktreeId}})
    await settle(async()=> (await readTasks(dir)).tasks.some(t=>t.id==='live'))
    const updated=await view({catalog:true})
    assert.deepEqual(updated.choices,JSON.parse(JSON.stringify(updated.choices)))
    assert.equal(updated.choices[0].projectKey,initial.worktrees[0].projectKey)
    assert.equal(updated.choices[0].worktreeKey,updated.worktrees.find(t=>t.workspace==='new-tree').worktreeKey)
    assert.ok(updated.choices[0].worktreeKey)
    assert.equal(updated.cards.length,1)
    events.get('workspace.removed')({workspaceId:trees.pop().worktreeId})
    await settle(async()=> (await view({catalog:true})).worktrees.length===2)
    assert.equal((await view({catalog:true})).choices.length,0)
  } finally {off();await rm(dir,{force:true,recursive:true})}
})

test('pins persist per session, missing workspaces reconnect and deleting a coordinator preserves its other tasks',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'board-pin-'))
  const methods=new Map(), storage=new Map()
  const host={events:{on(){}},panels:{handle:(k,f)=>methods.set(k,f),post(){}},
    storage:{get:k=>storage.get(k),set:(k,v)=>storage.set(k,v),delete:k=>storage.delete(k)}}
  const agents=['a','b','c'].map((id,i)=>({orcaSessionId:id,paneKey:'t:'+id,state:i===0?'blocked':'done',stateStartedAt:20+i}))
  const tree={hostId:'local',worktreeId:'ws',agents}
  let worktrees=[tree]
  const run=async()=>({worktrees})
  const boot=()=>start(host,{dir,run,enrich:()=>{}})
  let off=boot()
  const view=async()=>(await methods.get('board.view')({force:true})).cards
  const pin=(t,enabled)=>methods.get('board.action')({id:t.id,version:t.version,action:enabled?'pin':'unpin'})
  try {
    await view()
    const a=await register({id:'a'},'총괄',dir), b=await register({id:'b'},'핀 고정',dir,'title')
    const c=await register({id:'c'},'하위',dir)
    assert.equal((await view())[0].id,'a')
    await pin(b,true)
    off();off=boot()
    assert.equal((await view())[0].id,'b')
    worktrees=[]
    const lost=await view()
    assert.equal(lost.find(x=>x.id==='b').pinned,true)
    assert.equal(lost.find(x=>x.id==='a').canOpen,false)
    assert.equal(lost.find(x=>x.id==='a').status,'missing')
    await pin(b,false)
    assert.equal((await view()).some(x=>x.id==='b'),false)
    worktrees=[tree]
    assert.equal((await view()).find(x=>x.id==='b').canOpen,true)
    await pin(a,true)
    const group=methods.get('board.group')
    const move={version:c.version,parentVersion:a.version,from:null}
    const attach={parent:'a',add:['c'],remove:[],move}
    await assert.rejects(group({...attach,move:{...move,version:'stale'}}),/드래그/)
    await group(attach)
    assert.equal((await view()).find(x=>x.id==='a').children[0].id,'c')
    await assert.rejects(group(attach),/드래그/)
    await group({parent:'b',add:['c'],remove:[],expected:{c:'a'},move:{...move,from:'a',parentVersion:b.version}})
    assert.equal((await view()).find(x=>x.id==='b').children[0].id,'c')
    await group({parent:'b',add:[],remove:['c'],move:{...move,from:'b',parentVersion:b.version}})
    assert.ok((await view()).some(x=>x.id==='c'))
    await group(attach)
    await methods.get('board.remove')({items:[{id:'a',version:a.version}]})
    const after=await view()
    assert.equal(after.find(x=>x.id==='c').version,c.version)
    assert.equal(after.some(x=>x.id==='a'),false)
    assert.equal(storage.has('pinned-a'),false)
    await assert.rejects(group(attach),/드래그/)
    assert.ok(!(await readTasks(dir)).tasks.some(t=>t.id==='a'))
    await assert.rejects(pin(a,true))
  } finally {off();await rm(dir,{recursive:true,force:true})}
})

test('skill writes, live event, manual completion, reload, resume, and stale edits', async () => {
  const dir = await mkdtemp(join(tmpdir(),'session-board-test-'))
  const store = new Map(), handlers = new Map()
  let event, posts = 0
  const orca = {
    panels:{ handle:(name,fn)=>handlers.set(name,fn),post:()=>{ posts++ } },
    events:{ on:(_,fn)=>{event=fn} },
    storage:{ get:k=>store.get(k),set:(k,v)=>store.set(k,v),delete:k=>store.delete(k) }
  }
  const session = {id:'chat-1',project:'test',workspace:'dev',agent:'codex'}
  const raw = { orcaSessionId:session.id, paneKey:'structured-agent-session-chat-1:1',state:'working',stateStartedAt:10 }
  const run = async () => ({worktrees:[{hostId:'local',worktreeId:'ws',agents:[raw]}]})
  const view = () => handlers.get('board.view')()
  let stop = start(orca,{dir,run})
  try {
    assert.equal((await view()).cards.length,0)
    const task = await register(session,'첫 업무',dir)
    const act = (action,title='') => handlers.get('board.action')({ id:task.id,version:task.version,action,title },{})
    assert.equal((await view()).cards[0].lane,'working')
    await assert.rejects(act('complete'))
    raw.state='done'
    raw.stateStartedAt=60
    event({paneKey:raw.paneKey,state:'done',receivedAt:60})
    assert.ok(posts>0)
    assert.equal((await view()).cards[0].lane,'waiting')
    await act('complete')
    stop()
    stop = start(orca,{dir,run})
    assert.equal((await view()).cards[0].lane,'complete')
    await act('reopen')
    assert.equal((await view()).cards[0].lane,'waiting')
    await act('complete')
    event({paneKey:raw.paneKey,state:'working',receivedAt:Date.now()+1000})
    // The event records a journal entry asynchronously. Let that write finish
    // before replacing this task or cleaning up the temporary directory.
    await handlers.get('board.history')(task)
    assert.equal((await view()).cards[0].lane,'working')
    await register(session,'다음 업무',dir)
    await assert.rejects(act('edit','오래된 카드'))
    assert.equal((await view()).cards[0].title,'다음 업무')
    await writeFile(join(dir,'broken.json'),'{')
    assert.equal((await readTasks(dir)).skipped,1)
    assert.match((await view()).warning,/1건/)
  } finally {
    stop()
    await rm(dir,{recursive:true,force:true})
  }
})
