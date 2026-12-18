import { test,assert } from 'orca/testing'
import { mkdtemp,rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { start } from './worker.mjs'
import { register,readTasks } from '../skill/task-tracker/scripts/tasks.mjs'
import { readLinks } from '../skill/task-tracker/scripts/registry.mjs'

test('profiles use project identity across worktrees, filter before grouping, persist and never remove tasks',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'board-profiles-'))
  const methods=new Map(),storage=new Map()
  const host={grantedCapabilities:['workspace:read'],events:{on(){}},panels:{handle:(name,fn)=>methods.set(name,fn),post(){}},
    storage:{get:k=>storage.get(k),set:(k,v)=>storage.set(k,v),delete:k=>storage.delete(k)}}
  const tree=(repoId,id,session)=>({hostId:'local',worktreeId:'tree-'+id,repoId,repo:'Same',displayName:id,
    agents:session?[{orcaSessionId:session,paneKey:'p:'+session,conversationName:'title-'+session,state:'done',stateStartedAt:1}]:[]})
  const trees=[tree('personal-repo','dev','a'),tree('personal-repo','release','b'),tree('work-repo','dev2','c'),tree('empty','empty')]
  const run=async cmd=>cmd==='repo' ? {repos:[{id:'empty',repoIcon:{type:'letters',text:'E'}}]} : {worktrees:trees}
  const boot=()=>start(host,{dir,run,enrich:()=>{}})
  let off=boot()
  const call=(method,input={})=>methods.get('board.'+method)(input)
  const view=()=>call('view',{choose:true})
  const profiles=(input={})=>call('profiles',input)
  const select=id=>profiles({action:'select',id})
  try {
    await view()
    for(const id of ['a','b','c']) await register({id,project:'Same'},'private-'+id,dir)
    await call('group',{parent:'a',add:['c'],remove:[]})
    const initial=await profiles()
    assert.equal(initial.catalog.length,3)
    assert.equal(initial.icons.empty?.text,'E')
    assert.equal(initial.active,'')
    const all=await view()
    const key=id=>all.choices.find(c=>c.id===id).projectKey
    assert.equal(key('a'),key('b'))
    assert.notEqual(key('a'),key('c'))
    await select('work')
    assert.equal((await view()).cards.length,0)
    const save=async (id,name,keys)=>profiles({action:'save',revision:(await profiles()).revision,id,name,keys})
    await save('work','회사',[key('c')])
    const work=await view()
    assert.deepEqual(work.cards.map(c=>c.id),['c'])
    assert.ok(work.cards[0].outsideParent)
    assert.deepEqual(work.choices.map(s=>s.id),['c'])
    assert.ok(work.choices[0].outsideParent)
    assert.ok(!JSON.stringify(work).includes('private-a'))
    await save('personal','개인',[key('a')])
    const personal=await view()
    assert.deepEqual(personal.cards.map(c=>c.id).sort(),['a','b'])
    assert.equal(personal.worktrees.length,2)
    assert.equal(personal.cards.find(c=>c.id==='a').children,undefined)
    assert.equal(personal.cards.find(c=>c.id==='a').outsideChildren,1)
    assert.ok(personal.choices.find(c=>c.id==='a').coordinator)
    assert.ok(!JSON.stringify(personal).includes('private-c'))
    await assert.rejects(profiles({action:'save',id:'personal',name:'old',keys:[],revision:initial.revision}))
    await assert.rejects(save('work','company',['bogus']))
    await assert.rejects(save('','개인',[key('c')]))
    await assert.rejects(save('','  ',[]))
    trees.push(tree('personal-repo','new','d'))
    assert.ok((await view()).choices.some(c=>c.id==='d'))
    off();off=boot()
    assert.equal((await view()).profiles.active,'personal')
    const gone=trees.splice(0,1)[0]
    assert.equal((await view()).cards.find(c=>c.id==='a').status,'missing')
    trees.push(gone)
    const combined=await save('','공통',[key('a'),key('c')])
    assert.equal((await view()).cards.find(c=>c.id==='a').children[0].id,'c')
    await profiles({action:'delete',id:combined.active,revision:combined.revision})
    assert.equal((await view()).profiles.active,'')
    assert.deepEqual((await readTasks(dir)).tasks.map(t=>t.id).sort(),['a','b','c','d'])
    assert.equal((await readLinks(dir)).get('c').parent,'a')
    await select('personal')
    await select('')
    assert.equal((await view()).worktrees.length,5)
  } finally {off();await rm(dir,{recursive:true,force:true})}
})
