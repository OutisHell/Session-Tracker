import { readFile, mkdir, rename, writeFile, rm, stat, rmdir, readdir } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { languageCode } from './languages.mjs'
import { currentPath, samePath } from './location.mjs'
import { setTimeout as wait } from 'node:timers/promises'
import { containsSecret, readTasks, register, tasksPath, validId, summary, cli } from './tasks.mjs'

export const defaults = { language:'ko', registration:'ai', projectScope:'all', projectNames:'', updateMode:'completed', resumeDone:true, excludeBots:false, completionReport:true }
export function policy(value = {}) {
  return {
    language:languageCode(value.language),
    registration: ['manual','title','ai'].includes(value.registration) ? value.registration : defaults.registration,
    projectScope: ['all','include','exclude'].includes(value.projectScope) ? value.projectScope : defaults.projectScope,
    projectNames: typeof value.projectNames === 'string' ? value.projectNames.slice(0, 4000) : '',
    updateMode: ['keep','completed','ai'].includes(value.updateMode) ? value.updateMode :
      value.refreshTitle===false ? 'keep' : defaults.updateMode,
    excludeBots: value.excludeBots===true,
    completionReport: value.completionReport!==false,
    resumeDone: value.resumeDone !== false
  }
}
export function allowed(session, settings) {
  if (settings.registration === 'manual' || (settings.excludeBots && session.bot)) return false
  if (settings.projectScope === 'all') return true
  const names = settings.projectNames.split(/[\n,]/).map(s=>s.trim().toLowerCase()).filter(Boolean)
  const match = names.includes((session.project || '').toLowerCase())
  return settings.projectScope === 'include' ? match : !match
}
async function read(dir, name, fallback) {
  try { return JSON.parse(await readFile(join(dir,name),'utf8')) }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e }
}
async function save(dir, name, data) {
  const temp = join(dir, randomUUID()+'.tmp')
  try {
    await writeFile(temp,JSON.stringify(data)+'\n',{flag:'wx',mode:0o600})
    await rename(temp,join(dir,name))
  } finally { await rm(temp,{force:true}) }
}
export {read as readState, save as writeState}
// Share configuration and links with the installed skill, even when the panel is closed.
export const readPolicy = async (dir=tasksPath) => policy(await read(dir,'settings.state',{registration:'manual'}))
export const savePolicy = (dir, value) => save(dir,'settings.state',policy(value))
export async function botSessions(run=cli) {
  const data=await run('worktree','ps','--limit','10000')
  if (data.truncated || !Array.isArray(data.worktrees)) throw new Error('봇 세션 여부를 확인하지 못했어요.')
  return new Set(data.worktrees.filter(w=>w.hostId==='local' && (w.bot || w.botHome))
    .flatMap(w=>(w.agents||[]).map(a=>a.orcaSessionId?.replace(/^orca_session_id:/,''))).filter(validId))
}
// A small shared index lets the skill respect board removals and completed assignments
// even when no panel is open. Each update runs under the same lock as task writes.
export async function readIndex(dir) {
  const state=await read(dir,'board.state',{})
  return { removed:new Set(state.removed || []), done:new Map(state.done || []), bots:new Set(state.bots || []) }
}
export function saveIndex(dir, state) {
  return save(dir,'board.state',{removed:[...state.removed],done:[...state.done],bots:[...state.bots]})
}
export async function recordCompletion(dir,id,completion) {
  const state=await readIndex(dir)
  if (completion) state.done.set(id,completion)
  else state.done.delete(id)
  await saveIndex(dir,state)
}
export function canRefresh(t,settings,index) {
  if (!t) return true
  if (settings.updateMode==='keep') return false
  return settings.updateMode==='ai' || index.done.get(t.id)?.version===t.version
}
const stale=()=>new Error('선택한 업무가 변경되었어요. 다시 확인해 주세요.')
// Archives stay out of the hot path: neither live inventory nor the global
// registration skill scans their metadata or reopens their journals.
export async function readArchives(dir) {
  const names=(await readdir(dir)).filter(n=>n.endsWith('.archive') && validId(n.slice(0,-8)))
  const rows=[]
  for (let i=0;i<names.length;i+=32) {
    const batch=await Promise.all(names.slice(i,i+32).map(async name=>{
      const a=await read(dir,name,null)
      return a?.archived && validId(a.id) && name===a.id+'.archive' && validId(a.version) &&
        Number.isSafeInteger(a.archivedAt) && typeof a.title==='string' ? a : null
    }))
    rows.push(...batch.filter(Boolean))
  }
  return rows
}
// The active file is published before the journal. A restart between those
// two writes must finish the restore without starting another assignment.
export function finishRestore(h,task) {
  if (!task.restoredFrom || task.restoredFrom!==h.version || h.entries.at(-1)?.type!=='archive') return false
  h.version=task.version
  h.entries.push({type:'restore',at:Math.max(h.entries.at(-1).at,Date.now())})
  return true
}
export async function removeTasks(dir,items,metadata=new Map(),note='',authorize) {
  if (!Array.isArray(items) || !items.length || items.some(x=>!validId(x?.id)||!validId(x.version)))
    throw stale()
  if (typeof note!=='string' || note.length>800 || (note.trim() && items.length!==1)) throw stale()
  if (containsSecret(note)) throw new Error('마지막 요약에서 비밀번호나 인증 키를 빼 주세요.')
  return locked(dir,async()=>{
    const tasks=new Map((await readTasks(dir)).tasks.map(t=>[t.id,t]))
    const ids=new Set(items.map(x=>x.id))
    if (items.some(x=>tasks.get(x.id)?.version!==x.version))
      throw new Error('선택한 업무가 변경되었어요. 다시 확인해 주세요.')
    const state=await readIndex(dir), links=await readLinks(dir)
    if (authorize) await authorize()
    const snapshots=[]
    for (const id of ids) {
      const task=tasks.get(id), h=await read(dir,id+'.history',{entries:[]})
      if (h.guard && !h.guard.received && h.guard.until>Date.now()) throw new Error('완료 보고를 기다리고 있어요.')
      if (h.guard) {
        const pending=h.entries.findLast(e=>e.report==='pending')
        if (pending) pending.report='failed'
        delete h.guard
      }
      if (h.version!==task.version && !finishRestore(h,task)) {
        h.entries.push({type:h.version?'assigned':'registered',at:task.registered,title:task.title})
        h.version=h.assignment=task.version
        h.status=''
        h.since=h.through=0
        h.held=false
        h.changed=false
        h.closed=0
      }
      const at=Math.max(Date.now(),h.entries.at(-1)?.at||0)
      h.entries.push({type:'archive',at,...(note.trim()?{summary:note.trim()}:{})})
      const meta=metadata.get(id)||{}
      const done=state.done.get(id)
      snapshots.push({id,h,archive:{...task,archived:true,archivedAt:at,projectKey:meta.projectKey||'',
        pinned:!!meta.pinned,held:meta.held?.version===task.version?meta.held:null,
        done:done?.version===task.version?done:null}})
    }
    // Keep the original active file until its archive and journal are durable.
    for (const {id,h,archive} of snapshots) {
      await save(dir,id+'.archive',archive)
      await save(dir,id+'.history',h)
    }
    for (const id of ids) { state.removed.add(id); state.done.delete(id) }
    await saveIndex(dir,state)
    await save(dir,'links.state',[...links.values()].filter(l=>!ids.has(l.id)&&!ids.has(l.parent)))
    for (const id of ids) await rm(join(dir,id+'.json'),{force:true})
    return [...ids]
  })
}
// Caller holds the shared lock and has checked the current profile. A new
// version fences off stale confirmations, without changing the assignment.
export async function changeArchive(dir,{id,version,action,confirm}) {
  if (!validId(id) || !validId(version)) throw stale()
  const a=await read(dir,id+'.archive',null)
  if (!a?.archived || a.id!==id || a.version!==version || await read(dir,id+'.json',null)) throw stale()
  if (action==='purge' && confirm===true) {
    await rm(join(dir,id+'.history'),{force:true})
    await rm(join(dir,id+'.archive'))
    return null
  }
  if (action!=='restore') throw stale()
  const h=await read(dir,id+'.history',null)
  if (!h || h.version!==version) throw stale()
  const {archived,archivedAt,pinned,held,done,projectKey,...task}=a
  task.version=randomUUID()
  task.restoredFrom=version
  task.origin=task.origin==='title'?'manual':task.origin
  if (!finishRestore(h,task)) throw stale()
  const index=await readIndex(dir)
  await save(dir,id+'.json',task)
  index.removed.delete(id)
  if (done) index.done.set(id,{...done,version:task.version})
  await saveIndex(dir,index)
  await save(dir,id+'.history',h)
  await rm(join(dir,id+'.archive'),{force:true})
  return {projectKey,pinned,held:held && {...held,version:task.version},done:index.done.get(id)}
}
export async function readLinks(dir=tasksPath) {
  const data = await read(dir,'links.state',[])
  if (!Array.isArray(data)) throw new Error('세션 연결 정보를 읽지 못했어요.')
  return new Map(data.filter(r => validId(r.id) && validId(r.parent) && r.id !== r.parent &&
    Number.isSafeInteger(r.at)).map(r=>[r.id,r]))
}

// The worker and another session can register the same ID concurrently. Never hold this
// lock over a CLI call, inference, or UI round trip.
export async function locked(dir, fn) {
  await mkdir(dir,{recursive:true,mode:0o700})
  const lock = join(dir,'.write-lock')
  for (let n=0; ;n++) {
    try { await mkdir(lock); break }
    catch(e) {
      if (e.code !== 'EEXIST' || n>=120) throw e
      const info = await stat(lock).catch(()=>null)
      if (info && Date.now()-info.mtimeMs>120000) {
        await rmdir(lock).catch(()=>{})
      }
      await wait(25)
    }
  }
  try {
    // A skill may have started before the board changed folders. Never let
    // a writer waiting on the old folder lock modify the retained snapshot.
    if (samePath(dir,tasksPath) && !samePath(dir,currentPath())) throw new Error('Task storage changed. Retry.')
    return await fn()
  }
  finally { await rmdir(lock) }
}

export function taskTitle(s) {
  const str = (s.label || '').replace(/\s+/g,' ').trim()
  return str && str !== s.id ? str.slice(0,140) : [s.project,s.workspace,s.agent || '새 세션'].filter(Boolean).join(' · ').slice(0,140)
}
export async function registerHere(session, text, automatic, dir=tasksPath) {
  const prefs=await readPolicy(dir)
  const bot=prefs.excludeBots && (session.bot ?? (await botSessions()).has(session.id))
  if (bot) {
    if (automatic) return {skipped:true}
    throw new Error('봇 세션 제외 설정이 켜져 있어요.')
  }
  return locked(dir,async()=>{
    const p = await readPolicy(dir)
    const index=await readIndex(dir)
    const prior = (await readTasks(dir)).tasks.find(t=>t.id===session.id)
    if (automatic) {
      const journal=await read(dir,session.id+'.history',{})
      if (journal.guard?.until>Date.now() && journal.version===prior?.version) return {skipped:true}
      if (!allowed(session,p) || (!prior && index.removed.has(session.id)) ||
          (p.excludeBots && (index.bots.has(session.id) || !prefs.excludeBots))) return {skipped:true}
      const firstSummary=prior?.origin==='title' && p.registration==='ai' &&
        index.done.get(session.id)?.version!==prior.version
      if (prior && !firstSummary && !canRefresh(prior,p,index)) return {skipped:true}
      if (prior && p.registration==='title' && prior.origin!=='title' && p.updateMode!=='completed') return {skipped:true}
    }
    const useTitle = automatic && p.registration === 'title'
    const title = useTitle ? taskTitle(session) : summary(text)
    if (prior?.title === title && (!automatic || prior.origin!=='title' || useTitle)) return prior
    return register(session,title,dir,automatic ? (useTitle ? 'title' : 'agent') : 'manual')
  })
}

// One coordinator per child. Changes are deltas so an already-open picker never removes
// a different session's concurrent additions.
export async function linkSessions(dir, live, parent, add, remove, expected = null, move = null, summarizeNew = false) {
  if (!validId(parent) || !Array.isArray(add) || !Array.isArray(remove) ||
      [...add,...remove].some(id => !validId(id) || id === parent) || add.some(id=>remove.includes(id)))
    throw new Error('연결할 세션을 다시 확인해 주세요.')
  return locked(dir,async()=>{
    const existing = new Map((await readTasks(dir)).tasks.map(t=>[t.id,t]))
    const links = await readLinks(dir)
    // Dragging only moves existing cards. A stale drop must never register a deleted card.
    if (move) {
      const [id]=[...add,...remove]
      if (add.length+remove.length!==1 || !existing.has(id) || !existing.has(parent) ||
          existing.get(id).version!==move.version || existing.get(parent).version!==move.parentVersion ||
          (links.get(id)?.parent ?? null)!==move.from)
        throw new Error('드래그 중 업무나 연결이 바뀌었어요. 다시 시도해 주세요.')
    }
    if (links.has(parent)) throw new Error('이미 하위 세션입니다. 먼저 기존 연결을 해제해 주세요.')
    const parents = new Set([...links.values()].map(l=>l.parent))
    if (add.some(id=>parents.has(id))) throw new Error('하위 세션이 있는 총괄 카드는 먼저 연결을 정리해 주세요.')
    if (add.length && !live.get(parent)?.key) throw new Error('총괄 세션을 오르카에서 확인할 수 없습니다.')
    for (const id of add) {
      if (!live.get(id)?.key) throw new Error('오르카에서 확인되지 않는 세션이 있어요. 목록을 새로고침해 주세요.')
      const owner = links.get(id)?.parent
      if (owner && owner !== parent && expected?.[id] !== owner)
        throw new Error('다른 총괄 세션에 연결되어 있어요. 목록을 확인하고 다시 선택해 주세요.')
    }
    for (const id of remove) {
      if (links.get(id)?.parent !== parent) throw new Error('이미 연결이 바뀐 세션이 있어요. 목록을 다시 확인해 주세요.')
    }
    const created=[]
    for (const id of new Set(add.length ? [parent,...add] : [])) {
      if (existing.has(id)) continue
      // A resumed batch can retry only the titles created by this explicit request.
      const origin=summarizeNew && id!==parent ? 'fallback' : 'title'
      created.push(await register(live.get(id),taskTitle(live.get(id)),dir,origin))
    }
    for (const id of remove) links.delete(id)
    for (const id of add) if (links.get(id)?.parent!==parent) links.set(id,{id,parent,at:Date.now()})
    await save(dir,'links.state',[...links.values()])
    return { created, linked:add.length, detached:remove.length }
  })
}
