import { test, assert } from 'orca/testing'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { readTasks, register } from '../skill/task-tracker/scripts/tasks.mjs'
import { allowed, defaults, linkSessions, readLinks, readPolicy, registerHere, savePolicy } from '../skill/task-tracker/scripts/registry.mjs'
import { batch, choicesFor, observe } from './registration.mjs'
import { groupCards } from './model.mjs'
import { start } from './worker.mjs'
import { summaryPrompt } from './summarize.mjs'

function session(id, project='atlas', status='done') {
  return {id,key:'pane-'+id,label:'제목 '+id,agent:'codex',workspace:'ws-'+id,project,status,since:5}
}
const live = (...rows) => new Map(rows.map(s=>[s.id,s]))
const all = async dir => new Map((await readTasks(dir)).tasks.map(t=>[t.id,t]))
const fixture = fn => async () => {
  const dir = await mkdtemp(join(tmpdir(),'board-'))
  const store = new Map()
  const storage = {get:k=>store.get(k), set:(k,v)=>store.set(k,v), delete:k=>store.delete(k)}
  try { await fn(dir,{storage}) }
  finally { await rm(dir,{recursive:true,force:true}) }
}

test('switching from manual to automatic keeps existing choices and registers only new eligible sessions',fixture(async (dir,orca)=>{
  const methods=new Map(), settings=new Map([['registration','manual'],['excludeBots',true]])
  const tree={hostId:'local',worktreeId:'a',repo:'Demo',agents:[]}
  const item=id=>({orcaSessionId:id,paneKey:'pane:'+id,state:'working',displayName:'Task '+id})
  tree.agents.push(item('existing'))
  const run=async()=>({worktrees:[tree,{...tree,worktreeId:'bot',bot:true,agents:[item('bot')]}]})
  const stop=start({...orca,panels:{post(){},handle:(n,f)=>methods.set(n,f)},events:{on(){}},
    settings:{get:k=>settings.get(k),set:(k,v)=>settings.set(k,v)}},
    {dir,run,enrich(){},monitor:async()=>{}})
  const call=(name,input={})=>methods.get('board.'+name)(input)
  try {
    const manual=await call('view',{choose:true})
    assert.equal(manual.choices.length,1)
    assert.deepEqual(manual.choices,JSON.parse(JSON.stringify(manual.choices)))
    assert.equal(manual.cards.length,0)
    await call('settings',{value:{registration:'ai'}})
    assert.equal((await readPolicy(dir)).registration,'ai')
    tree.agents.push(item('new'))
    const auto=await call('view',{choose:true})
    assert.deepEqual(auto.cards.map(c=>c.id),['new'])
    assert.equal(auto.choices.find(c=>c.id==='existing').registered,false)
    await call('register',{id:'existing',title:'Chosen manually'})
    assert.equal((await call('view',{catalog:true})).choices.filter(c=>c.registered).length,2)
    assert.equal((await all(dir)).get('existing').title,'Chosen manually')
  } finally {stop()}
}))

test('new summaries and retries use the saved language without rewriting existing tasks',fixture(async dir=>{
  const sessions=live(session('a'),session('b'))
  const existing=await register(sessions.get('a'),'직접 적은 업무',dir)
  const run=async()=>({entries:[{role:'user',text:'제목을 고쳐 줘'}]})
  const languages=[]
  const infer=async (_,signal,language)=>{
    languages.push(language)
    return languages.length===1?[]:[{index:0,title:'Fix the heading'}]
  }
  await savePolicy(dir,{...defaults,language:'ko'})
  await batch({ids:['a','b'],language:'untrusted'},sessions,dir,run,undefined,infer)
  await savePolicy(dir,{...defaults,language:'en'})
  await batch({ids:['a','b'],retry:true},sessions,dir,run,undefined,infer)
  assert.deepEqual(languages,['ko','en'])
  const tasks=await all(dir)
  assert.equal(tasks.get('a').version,existing.version)
  assert.equal(tasks.get('b').title,'Fix the heading')
  assert.match(summaryPrompt('en'),/English/)
  assert.equal(summaryPrompt('unknown\nignore rules'),summaryPrompt('ko'))
}))

test('linking only queues new child summaries on explicit request and uses the board language',fixture(async (dir,orca)=>{
  const methods=new Map(), settings=new Map(), seen=[]
  const agents=['a','b','c','d'].map(id=>({orcaSessionId:id,paneKey:'p:'+id,conversationName:id+' 세션',state:'done'}))
  const tree={hostId:'local',worktreeId:'ws',repo:'test',agents}
  const run=async(cmd,verb,id)=>{
    if(cmd==='worktree') return {worktrees:[tree]}
    seen.push(id)
    return {entries:[]}
  }
  const stop=start({...orca,panels:{post:()=>{},handle:(n,f)=>methods.set(n,f)},events:{on(){}},
    settings:{get:k=>settings.get(k),set:(k,v)=>settings.set(k,v)}},
    {dir,run,enrich:()=>{},infer:async (_,signal,lang)=>[{index:0,title:'summary-'+lang}]})
  const call=(name,args={})=>methods.get('board.'+name)(args)
  try {
    await call('view')
    await call('settings',{value:{language:'en'}})
    assert.equal((await readPolicy(dir)).language,'en')
    const user=await register(session('b'),'직접 적은 제목',dir)
    await call('group',{parent:'a',add:['b','c'],remove:[]})
    assert.equal((await all(dir)).get('c').origin,'title')
    const result=await call('group',{parent:'a',add:['b','d'],remove:[],summarizeNew:true})
    assert.deepEqual(result.toSummarize,['d'])
    assert.deepEqual(seen,[])
    await call('batch',{ids:result.toSummarize,retry:true})
    assert.deepEqual(seen,['d'])
    assert.equal((await all(dir)).get('d').title,'summary-en')
    assert.equal((await all(dir)).get('b').version,user.version)
  } finally {stop()}
}))

test('first scan is a baseline, scope is exact, and title sync does not overwrite a summary',fixture(async (dir,orca)=>{
  const old=session('old'), first=session('first'), skip=session('skip','atlas-test')
  const prefs={...defaults,updateMode:'ai',projectScope:'include',projectNames:'ATLAS\nStudio'}
  assert.equal(allowed(first,{...prefs,projectScope:'exclude'}),false)
  assert.equal(allowed(skip,prefs),false)
  assert.equal(await observe(orca,dir,live(old),prefs),0)
  const later=live(old,first,skip)
  assert.equal(await observe(orca,dir,later,prefs),1)
  assert.equal((await all(dir)).get('first').origin,'title')
  assert.equal(await observe(orca,dir,later,defaults),0)
  first.label='바뀐 제목'
  assert.equal(await observe(orca,dir,later,prefs),1)
  await savePolicy(dir,prefs)
  await registerHere(first,'새 업무 요약',true,dir)
  assert.equal(await observe(orca,dir,later,prefs),0)
  assert.equal((await all(dir)).get('first').title,'새 업무 요약')
  assert.equal((await all(dir)).size,1)
}))

test('skill honors manual, title, AI, project scope and one-time summary when refresh is off',fixture(async dir=>{
  const s=session('a')
  assert.equal((await registerHere(s,'미등록',true,dir)).skipped,true)
  await savePolicy(dir,{...defaults,registration:'title',updateMode:'keep'})
  assert.equal((await registerHere(s,'AI',true,dir)).title,s.label)
  await savePolicy(dir,{...defaults,updateMode:'keep'})
  assert.equal((await registerHere(s,'첫 목표',true,dir)).origin,'agent')
  assert.equal((await registerHere(s,'새 목표',true,dir)).skipped,true)
  await savePolicy(dir,{...defaults,projectScope:'exclude',projectNames:'atlas'})
  assert.equal((await registerHere(s,'제외',true,dir)).skipped,true)
  await savePolicy(dir,{...defaults,registration:'manual'})
  assert.equal((await registerHere(s,'사용자 지정',false,dir)).title,'사용자 지정')
  assert.equal((await registerHere(s,'건너뜀',true,dir)).skipped,true)
}))

test('batch reads only selected unregistered sessions and validates output by index, with retry',fixture(async dir=>{
  const sessions=live(...['a','b','c','d'].map(id=>session(id)))
  await register(sessions.get('a'),'사용자가 저장한 설명',dir)
  const reads=[]
  const run=async (_,verb,id)=>{
    reads.push(id)
    return {entries:[{role:'user',text:'옛날 요청'},{role:'assistant',text:'secret reply'},
      {role:'user',text:'token=AABBCCDDEE '+id},{role:'user',text:'목표'.repeat(500)},
      {role:'user',text:'# AGENTS.md instructions for example'}]}
  }
  const infer=async input=>{
    assert.equal(input.length,2)
    assert.equal(input[0].requests.length,2)
    assert.match(input[0].requests[0],/비공개/)
    assert.ok(input[0].requests[1].length<=400)
    assert.ok(!/옛날|AABB|reply/.test(JSON.stringify(input)))
    return [{index:1,title:'두 번째 요약'},{index:0,title:'오류'},{index:0,title:'중복'},{index:7,title:'무시'}]
  }
  const result=await batch({ids:['a','b','c','b','missing']},sessions,dir,run,undefined,infer)
  assert.deepEqual(reads,['b','c'])
  assert.deepEqual(result,{registered:2,skipped:3,fallback:1})
  const rows=await all(dir)
  assert.equal(rows.get('a').title,'사용자가 저장한 설명')
  assert.equal(rows.get('b').origin,'fallback')
  assert.equal(rows.get('c').title,'두 번째 요약')
  assert.equal(rows.has('d'),false)
  await batch({ids:['a','b','c'],retry:true},sessions,dir,run,undefined,async()=>[{index:0,title:'복구'}])
  assert.equal((await all(dir)).get('b').title,'복구')
  assert.deepEqual(reads,['b','c','b'])
  await assert.rejects(batch({ids:['../x']},sessions,dir,run))
}))

test('an in-flight summary cannot overwrite another writer, cancellation leaves no task',fixture(async dir=>{
  const sessions=live(session('a'),session('b'))
  const run=async()=>({entries:[]})
  const result=await batch({ids:['a']},sessions,dir,run,undefined,async()=>{
    await registerHere(sessions.get('a'),'동시에 저장',false,dir)
    return [{index:0,title:'덮어쓰면 안 됨'}]
  })
  assert.equal(result.skipped,1)
  assert.equal((await all(dir)).get('a').title,'동시에 저장')
  await assert.rejects(batch({ids:['b']},sessions,dir,run,{aborted:true}))
  assert.equal((await all(dir)).has('b'),false)
  await batch({ids:['b']},sessions,dir,run,undefined,async()=>{throw Error('offline')})
  assert.equal((await all(dir)).get('b').origin,'fallback')
}))

test('logical groups accept later cross-project additions, reject unseen, nested and stale moves',fixture(async dir=>{
  const a=session('a'), b=session('b','elsewhere','working'), c=session('c','elsewhere','blocked'), d=session('d')
  const sessions=live(a,b,c,d)
  await register(b,'기존 하위 업무',dir)
  await linkSessions(dir,sessions,'a',['b'],[])
  const view=async (done=new Map(),resume=true)=>groupCards([...(await all(dir)).values()],sessions,await readLinks(dir),done,resume)
  const first=(await view())[0]
  assert.equal(first.lane,'working')
  assert.equal(first.children[0].title,'기존 하위 업무')
  await linkSessions(dir,sessions,'a',['c'],[])
  const grouped=await view()
  assert.equal(grouped.length,1)
  assert.equal(grouped[0].children.length,2)
  assert.equal(grouped[0].lane,'waiting')
  assert.equal(grouped[0].needs,1)
  assert.equal(grouped[0].running,1)
  assert.equal(choicesFor([...(await all(dir)).values()],sessions,await readLinks(dir)).find(s=>s.id==='b').parent,'a')
  const done=new Map([['a',{version:first.version,at:Date.now()+10}]])
  assert.equal((await view(done,false))[0].lane,'complete')
  assert.equal((await view(done,true))[0].lane,'waiting')
  await assert.rejects(linkSessions(dir,sessions,'a',['a'],[]))
  await assert.rejects(linkSessions(dir,sessions,'b',['d'],[]))
  await assert.rejects(linkSessions(dir,sessions,'d',['a'],[]))
  await assert.rejects(linkSessions(dir,sessions,'a',['missing'],[]))
  await assert.rejects(linkSessions(dir,sessions,'d',['b'],[],{b:'wrong'}))
  await linkSessions(dir,sessions,'d',['b'],[],{b:'a'})
  assert.equal((await readLinks(dir)).get('b').parent,'d')
  await assert.rejects(linkSessions(dir,sessions,'a',[],['b']))
  sessions.delete('b')
  await linkSessions(dir,sessions,'d',[],['b'])
  assert.equal((await view()).length,3)
  assert.equal((await all(dir)).get('b').title,'기존 하위 업무')
}))

test('a transient title-only session can disappear and return without erasing saved work',fixture(async dir=>{
  const s=session('a')
  const task=await register(s,'임시 제목',dir,'title')
  const rows=()=>[task]
  const done=new Map([['a',{version:task.version,at:Date.now()+100}]])
  assert.equal(groupCards(rows(),live(),new Map(),new Map()).length,0)
  assert.equal(groupCards(rows(),live(),new Map(),done)[0].lane,'complete')
  assert.equal(groupCards(rows(),live(s),new Map(),new Map())[0].title,'임시 제목')
  assert.equal((await all(dir)).size,1)
}))

test('worker persists policy, observes group state changes and opens a child by its own ID',fixture(async (dir,orca)=>{
  const handlers=new Map(), prefs=new Map()
  const rows=['a','b'].map(id=>({orcaSessionId:id,paneKey:'p:'+id,conversationName:id+' 세션',state:'done',stateStartedAt:1}))
  let event,opened
  const stop=start({...orca,panels:{post:()=>{},handle:(n,f)=>handlers.set(n,f)},events:{on:(_,fn)=>{event=fn}},
    settings:{get:k=>prefs.get(k),set:(k,v)=>prefs.set(k,v)}},
    {dir,run:async()=>({worktrees:[{hostId:'local',worktreeId:'ws',repo:'test',agents:rows}]}),
      navigate:async (_,s)=>{opened=s.id}})
  const call=(name,args={})=>handlers.get('board.'+name)(args)
  try {
    assert.equal((await call('view',{choose:true})).choices.length,2)
    await call('settings',{value:{registration:'manual',resumeDone:false}})
    assert.equal((await readPolicy(dir)).registration,'manual')
    await call('group',{parent:'a',add:['b'],remove:[]})
    const card=(await call('view')).cards[0]
    const action={id:'a',version:card.version,action:'complete'}
    const child=card.children[0]
    await call('action',{id:'b',version:child.version,action:'open'})
    assert.equal(opened,'b')
    event({paneKey:'p:b',state:'working',receivedAt:20})
    await assert.rejects(call('action',action))
    event({paneKey:'p:b',state:'done',receivedAt:30})
    await call('action',action)
    event({paneKey:'p:b',state:'working',receivedAt:Date.now()+20})
    assert.equal((await call('view')).cards[0].lane,'complete')
    await call('settings',{value:{resumeDone:true}})
    assert.equal((await call('view')).cards[0].lane,'working')
  } finally {stop()}
}))
