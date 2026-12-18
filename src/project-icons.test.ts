import { test, assert } from 'orca/testing'
import { inventory, cardFor } from './model.mjs'
import { readProjectIcons, projectIconCache, readThumbnails } from './project-icons.mjs'
import { setImmediate as tick } from 'node:timers/promises'
import { readFileSync } from 'node:fs'

test('listing ships text Lucide data without requiring a compressed archive',()=>{
  const data=JSON.parse(readFileSync(new URL('../vendor/lucide-nodes.json',import.meta.url),'utf8'))
  assert.ok(Object.keys(data).length>2000)
})

const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg=='
const upload={type:'image',source:'upload',src:png}
const remote={type:'image',source:'github',src:'https://github.com/sample.png'}
const sample=(id,repoIcon)=>({id,displayName:'같은 이름',repoIcon})
const answer={repos:[sample('local-a',upload),sample('local-b',remote),sample('other',remote)],
  repoIconIds:{'local|local-b':'native-1','local|other':'native-2','remote|local-a':'remote-id'}}

test('board icons use the local project ID, not the display name, and expose no remote URL',async()=>{
  const inv=inventory({worktrees:['local-a','local-b'].map((repoId,i)=>({hostId:'local',repoId,repo:'같은 이름',
    worktreeId:'ws'+i,agents:[{orcaSessionId:'s'+i,paneKey:'p'+i,state:'done'}]}))})
  assert.equal(cardFor({id:'s0'},inv.get('s0')).repoId,'local-a')
  const icons=await readProjectIcons(['local-a','local-b'],async(...args)=>{
    assert.deepEqual(args,['repo','list'])
    return answer
  },async ids=>{
    assert.deepEqual(ids,['native-1'])
    return {icons:[{id:'native-1',dataUrl:png},{id:'other',dataUrl:png}]}
  })
  assert.equal(icons['local-a'].src,png)
  assert.equal(icons['local-b'].src,png)
  assert.equal(icons.other,undefined)
  assert.ok(!JSON.stringify(icons).includes('https:'))
})

test('image failures keep offline uploads, custom letters, emoji and bundled Lucide art',async()=>{
  const repos=[...answer.repos,sample('emoji',{type:'emoji',emoji:'🌿'}),sample('custom',{type:'letters',text:'AB'}),
    sample('pictogram',{type:'lucide',name:'BookOpen'}),sample('unsafe',{type:'image',src:'data:image/svg+xml;base64,AAAA'}),
    sample('missing',{type:'lucide',name:'not-real'})]
  const icons=await readProjectIcons(repos.map(r=>r.id),async()=>({...answer,repos}),async()=>{throw Error('offline')})
  assert.equal(icons['local-a'].src,png)
  assert.equal(icons['local-b'],undefined)
  assert.equal(icons.emoji.text,'🌿')
  assert.equal(icons.custom.text,'AB')
  assert.equal(icons.pictogram.nodes[0][0],'path')
  assert.equal(icons.unsafe,undefined)
  assert.equal(icons.missing,undefined)
})

test('icon refresh never blocks the board, deduplicates work and clears a removed icon',async()=>{
  let calls=0,changes=0,data=answer
  const cache=projectIconCache(async ids=>{calls++;return readProjectIcons(ids,async()=>data)},()=>changes++)
  assert.equal(cache(['local-a'])['local-a'],undefined)
  cache(['local-a','local-a'])
  await tick()
  assert.equal(cache(['local-a'])['local-a'].src,png)
  assert.equal(calls,1)
  assert.equal(changes,1)
  data={repos:[]}
  cache(['local-a'],true)
  await tick()
  assert.equal(cache(['local-a'])['local-a'],undefined)
  assert.equal(changes,2)
})

test('native thumbnails use read-only access and local icon IDs in batches of at most 16',async()=>{
  const entries=Array.from({length:18},(_,i)=>sample('repo-'+i,remote))
  const repoIconIds=Object.fromEntries(entries.map((r,i)=>['local|'+r.id,'key-'+Math.min(16,i)]))
  const batches=[]
  const connect=async allowed=>{
    assert.equal(await allowed(true),false)
    assert.equal(await allowed(false),true)
    return {read(method,{ids}){
      assert.equal(method,'sidebarInputs.repoIcons')
      batches.push(ids.length)
      return {icons:ids.map(id=>({id,dataUrl:png}))}
    }}
  }
  const result=await readProjectIcons(entries.map(r=>r.id),async()=>({repos:entries,repoIconIds}),
    ids=>readThumbnails({grantedCapabilities:['workspace:read']},ids,connect))
  assert.deepEqual(batches,[16,1])
  assert.equal(Object.keys(result).length,18)
})

test('an icon change during the first read is picked up on the queued refresh',async()=>{
  let release
  const wait=new Promise(resolve=>{release=resolve})
  const cache=projectIconCache(async ([id])=>{ await wait; return {[id]:{text:id}} },()=>{})
  cache(['old'])
  cache(['new'])
  release()
  await tick()
  assert.equal(cache(['new']).new.text,'new')
})
