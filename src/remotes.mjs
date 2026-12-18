import { createHash } from 'node:crypto'
import { validId } from '../skill/task-tracker/scripts/tasks.mjs'
import { inventory } from './model.mjs'
import { terminalFor } from './session-info.mjs'
import desktop from '../vendor/desktop.cjs'

const storeKey='remote-sources-v1'
export const sourceOf=id=>/^[a-f0-9]{24}_remote_([a-f0-9]{20})$/.exec(id)?.[1]
const identity=env=>createHash('sha256').update(JSON.stringify([env.id,env.runtimeId])).digest('hex').slice(0,20)
const label=value=>typeof value==='string'?value.trim().slice(0,100):''
const unavailable=()=>new Error('오르카 연결 또는 로컬 저장소를 확인해 주세요.')

// Only the public name and an opaque key cross the panel boundary. Resolve the
// current Orca pairing again before polling, including after a desktop restart.
export function remoteSources(store,run,accept,changed,cacheKey) {
  const selected=new Map(), snapshots=new Map(), flights=new Map()
  let stopped=false, timer
  const ready=(async()=>{
    if (!run) return
    const saved=await store.get(storeKey)
    for (const source of Array.isArray(saved)?saved:[]) {
      if (/^[a-f0-9]{20}$/.test(source.key) && validId(source.id) && source.id!=='local')
        selected.set(source.key,source)
    }
  })()
  async function discover() {
    if (!run) return []
    try {
      const {environments}=await run(null,'environment','list')
      return environments.filter(e=>validId(e.id) && !e.id.startsWith('-') && e.id!=='local' && e.runtimeId)
        .map(e=>({key:identity(e),id:e.id,name:label(e.name)||e.id}))
    } catch {throw unavailable()}
  }
  const current=source=>!stopped && selected.get(source.key)===source
  async function poll(source) {
    const {key,id}=source
    let next
    try {
      if (!(await discover()).some(e=>e.key===key) || !current(source)) throw unavailable()
      const [raw,host]=await Promise.all([
        run(id,'worktree','ps','--limit','10000'),
        source.machine ? null : run(id,'host','name').catch(()=>null)
      ])
      const machine=label(host?.machineName)
      if (machine && current(source)) {
        source.machine=machine
        await store.set(storeKey,[...selected.values()])
      }
      const trees=[]
      const sessions=inventory(raw,trees,{...source,name:source.machine||source.name})
      // Ignore volatile CLI output outside the board model. A report may arrive
      // without a new status timestamp, so its source bypasses this fast path.
      const scope=cacheKey(key)
      const signature=scope && createHash('sha256').update(JSON.stringify([scope,trees,[...sessions.values()]])).digest('hex')
      if (signature && signature===snapshots.get(key)?.signature) return
      next={sessions,trees,offline:false,signature}
    } catch {
      if (!current(source) || snapshots.get(key)?.offline) return
      const previous=snapshots.get(key)
      next={sessions:new Map([...(previous?.sessions||[])].map(([id,s])=>[id,{...s,key:null,offline:true}])),
        trees:previous?.trees||[],offline:true}
    }
    if (!current(source)) return
    if (!next.offline) await accept(next.sessions,key,()=>current(source))
    if (!current(source)) return
    snapshots.set(key,next)
    await changed()
  }
  function refresh(key) {
    return Promise.all([...selected.values()].filter(s=>!key || s.key===key).map(source=>{
      if (!flights.has(source)) {
        const work=poll(source).finally(()=>flights.delete(source))
        flights.set(source,work)
      }
      return flights.get(source)
    }))
  }
  const kick=()=>refresh().catch(()=>{})
  ready.then(()=>{
    if (stopped || !run) return
    kick()
    timer=setInterval(kick,15000)
    timer.unref?.()
  }).catch(()=>{})
  async function configure(input) {
    await ready
    const hosts=await discover()
    if (input.enabled!==undefined) {
      if (!Array.isArray(input.enabled) || input.enabled.some(k=>!hosts.some(s=>s.key===k) && !selected.has(k)))
        throw unavailable()
      const next=[...new Set(input.enabled)].map(k=>selected.get(k)||hosts.find(s=>s.key===k))
      await store.set(storeKey,next)
      selected.clear()
      for (const s of next) selected.set(s.key,s)
      for (const key of snapshots.keys()) if (!selected.has(key)) snapshots.delete(key)
      await changed()
      kick()
    }
    if (input.refresh) await refresh()
    const all=new Map([...hosts,...selected.values()].map(s=>[s.key,s]))
    return {servers:[...all.values()].map(s=>({key:s.key,name:s.machine||s.name,enabled:selected.has(s.key)}))}
  }
  function append(sessions,trees) {
    for (const {sessions:items,trees:rows} of snapshots.values()) {
      for (const [id,s] of items) sessions.set(id,s)
      trees.push(...rows)
    }
  }
  function decorate(task) {
    const key=sourceOf(task.id), source=selected.get(key)
    if (!source) return task
    return {...task,remote:source.machine||source.name,offline:snapshots.get(key)?.offline??true}
  }
  return {configure,append,decorate,refresh,kick,
    visible(id){const key=sourceOf(id);return !key || selected.has(key)},
    observed(id){const key=sourceOf(id);return !key || snapshots.get(key)?.offline===false},
    stop(){stopped=true;clearInterval(timer)}}
}

// The CLI's switch and activate commands ask the server's window first.
// Use Orca's paired-terminal desktop reveal directly on the board's host.
export async function openRemote(orca,run,s,signal,connect=desktop.connectLocal,current=()=>true) {
  const allowed=()=>!signal?.aborted && current() && ['agent:read','workspace:read','workspace:write']
    .every(cap=>orca.grantedCapabilities?.includes(cap))
  if (!s?.key || !validId(s.route?.id) || s.route.id==='local' || !allowed()) throw unavailable()
  const {id,sessionId}=s.route
  const target={executionHostId:'runtime:'+encodeURIComponent(id),worktreeId:s.worktreeId}
  try {
    if (s.kind==='terminal') {
      const t=terminalFor(s,(await run(id,'terminal','list','--limit','10000')).terminals)
      if (!t || !t.tabId || !t.leafId) throw unavailable()
      target.tabId=t.tabId
      target.leafId=t.leafId
    } else {
      // A chat has a structured pane key, not a terminal handle. Desktop
      // reveal can select its workspace but does not certify the chat tab.
      const [tabId]=s.key.split(':')
      if (s.kind!=='chat' || tabId!=='structured-agent-session-'+sessionId) throw unavailable()
      target.tabId=tabId
    }
    if (!allowed()) throw unavailable()
    const {read}=await connect(allowed)
    const {reveal}=await read('terminal.reveal',target,11000,signal)
    if (reveal?.navigated!==true || !Object.entries(target).every(([k,v])=>reveal[k]===v))
      throw unavailable()
    if (s.kind==='terminal') return {exact:true}
    return {exact:false,message:'탭 선택을 확인하지 못했어요. 워크스페이스에서 세션을 선택해 주세요.'}
  } catch {throw new Error('워크스페이스를 열지 못했습니다.')}
}
