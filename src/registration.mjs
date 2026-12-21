import { readTasks, register, validId } from '../skill/task-tracker/scripts/tasks.mjs'
import { defaults, policy, allowed, locked, savePolicy, readPolicy, taskTitle, readIndex, saveIndex, canRefresh } from '../skill/task-tracker/scripts/registry.mjs'
import { readJournal } from '../skill/task-tracker/scripts/journal.mjs'
import { summarize } from './summarize.mjs'
import { savedBotIds } from './session-info.mjs'
import { activityFor } from './model.mjs'

export async function getPreferences(orca,dir) {
  const entries = await Promise.all(Object.keys(defaults).map(async key=>[key,await orca.settings?.get(key)]))
  const settings=policy(Object.fromEntries(entries))
  await savePolicy(dir,settings)
  return settings
}

// On first activation, establish a baseline instead of bulk-registering old conversations.
export async function observe(orca,dir,sessions,prefs,worktrees=[],sourceKey='') {
  const seenKey=sourceKey?'seen-remote-'+sourceKey:'seen-v1'
  const previous = await orca.storage.get(seenKey)
  const seen = new Set(Array.isArray(previous) ? previous : [])
  const eligible = [...sessions.values()].filter(s=>s.key && s.label && s.label!==s.id)
  const fresh = eligible.filter(s=>!seen.has(s.id))
  const initial = !Array.isArray(previous)
  let count=0
  await locked(dir,async()=>{
      const index=await readIndex(dir)
      const all = new Map((await readTasks(dir)).tasks.map(t=>[t.id,t]))
      let changed=false
      const missing=sourceKey?[]:[...all.keys()].filter(id=>!sessions.has(id) && !index.bots.has(id))
      for (const id of savedBotIds(missing,worktrees)) {index.bots.add(id);changed=true}
      for (const s of sessions.values()) {
        if (s.bot && !index.bots.has(s.id)) {index.bots.add(s.id); changed=true}
        if (s.bot===false && index.bots.delete(s.id)) changed=true
      }
      if (changed) await saveIndex(dir,index)
      if ((initial && !sourceKey) || prefs.registration==='manual') return
      for (const s of eligible) {
        if (!allowed(s,prefs)) continue
        if (s.label.includes('$task-tracker 완료 보고 ') || s.label.includes('BOARD_REPORT_')) continue
        const t = all.get(s.id)
        if (!t && (seen.has(s.id)||index.removed.has(s.id))) continue
        if (t) {
          const done=index.done.get(s.id)
          if (t.title===taskTitle(s) || !canRefresh(t,prefs,index)) continue
          if (done) {
            const h=await readJournal(dir,s.id)
            if (h.version===t.version && (h.guard || (h.through && s.since<=h.through))) continue
          }
          if (prefs.updateMode==='completed' && (s.since<=done.at || done.label===taskTitle(s))) continue
          if (prefs.updateMode==='ai' && t.origin!=='title') continue
        }
        await register(s,taskTitle(s),dir,'title')
        count++
      }
  })
  if (initial || fresh.length) await orca.storage.set(seenKey,[...new Set([...seen,...fresh.map(s=>s.id)])].slice(-8000))
  return count
}

export function choicesFor(tasks,sessions,links) {
  const cards = new Map(tasks.map(t=>[t.id,t]))
  const parents = new Set([...links.values()].map(x=>x.parent))
  return [...sessions.values()].filter(s=>s.key).sort((a,b)=>b.since-a.since).map(s=>{
    const t=cards.get(s.id), parent=links.get(s.id)?.parent
    return {id:s.id,label:s.label,project:s.project,workspace:s.workspace,agent:s.agent,
      ...(s.remote?{remote:s.remote,remoteSessionId:s.route.sessionId}:{}),
      projectKey:s.projectKey,worktreeKey:s.worktreeKey,
      title:t?.title || '',registered:!!t,parent:parent||null,parentTitle:cards.get(parent)?.title || '',
      coordinator:parents.has(s.id),origin:t?.origin || '',status:activityFor(s).status,
      // Optional metadata can be absent on remote sessions or unsupported providers.
      // Orca requires every property of a panel response to be a JSON value.
      model:s.model ?? '',effort:s.effort ?? '',bot:!!s.bot}
  })
}

export async function batch({ ids, retry=false },sessions,dir,run,signal,infer) {
  if (!Array.isArray(ids) || !ids.length || ids.length>6 || ids.some(id=>!validId(id))) throw new Error('세션을 1~6개씩 선택해 주세요.')
  const before = new Map((await readTasks(dir)).tasks.map(t=>[t.id,t]))
  const targets = [...new Set(ids)].map(id=>sessions.get(id)).filter(s=>s?.key &&
    (!before.has(s.id) || (retry && before.get(s.id).origin==='fallback')))
  let summaries=new Map()
  const {language}=await readPolicy(dir)
  try { summaries=await summarize(targets,run,signal,infer,language) } catch { /* per-row fallback, with retry */ }
  if (signal?.aborted) throw new Error('등록을 취소했어요.')
  return locked(dir,async()=>{
    const now = new Map((await readTasks(dir)).tasks.map(t=>[t.id,t]))
    const result={registered:0, fallback:0, skipped:ids.length}
    for (const s of targets) {
      if (now.get(s.id)?.version!==before.get(s.id)?.version) continue
      const text=summaries.get(s.id)
      await register(s,text || taskTitle(s),dir,text?'bulk':'fallback')
      result.registered++
      if (!text) result.fallback++
      result.skipped--
    }
    return result
  })
}
