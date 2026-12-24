import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { existsSync, readdirSync } from 'node:fs'
import { childActivityReader } from './codex-activity.mjs'

const require = createRequire(import.meta.url)
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const label = value => typeof value==='string' && /^[\w./:+@ -]{1,100}$/.test(value) ? value : ''
export function readOnly(file) {
  if (!isAbsolute(file) || !existsSync(file)) return null
  const {DatabaseSync} = require('node:sqlite')
  return new DatabaseSync(file,{readOnly:true,allowExtension:false})
}

// Only project model, effort and child activity metadata.
// A missing profile or an unknown schema disables that feature, never guesses a model.
export function enrichSessions(sessions, {profile=process.env.ORCA_USER_DATA_PATH,
  codexHome=process.env.CODEX_HOME || join(homedir(),'.codex'), tracked}={}) {
  if (!profile || !isAbsolute(profile)) return
  let db,links,threads
  const linkedThreads=new Map()
  try {
    db=readOnly(join(profile,'agent-session-domain.db'))
    const info=db?.prepare(`SELECT json_extract(record_json,'$.options.model') AS model,
      json_extract(record_json,'$.options.effort') AS effort,
      json_extract(record_json,'$.providerHandleChain[#-1].handle.threadId') AS threadId
      FROM agent_session_records WHERE session_id=?
        AND json_extract(record_json,'$.location.executionHostId')='local'
        AND json_extract(record_json,'$.location.workspaceId')=?`)
    for (const item of sessions.values()) {
      if (!item.key || item.kind!=='chat') continue
      const row=info?.get(item.id,item.worktreeId)
      if (!row) continue
      item.model=label(row.model)
      item.effort=label(row.effort)
      if (row.threadId) linkedThreads.set(item.id,row.threadId)
    }
  } catch { /* optional desktop metadata */ }
  finally { db?.close() }

  try {
    const needsActivity=i=>tracked?.has(i.id) && !i.internalRunning && !i.internalNeeds &&
      i.status!=='working' && i.status!=='blocked'
    const missing=[...sessions.values()].filter(i=>i.key && (!i.model || needsActivity(i)) && i.agent?.toLowerCase()==='codex')
    if (!missing.length) return
    links=readOnly(join(profile,'agent-hooks','agent-identities.db'))
    const file=readdirSync(codexHome).filter(n=>/^state_\d+\.sqlite$/.test(n))
      .sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))[0]
    if (!file) return
    threads=readOnly(join(codexHome,file))
    const resolve=links?.prepare(`SELECT DISTINCT provider_session_id AS id FROM provider_links WHERE orca_session_id=?
      AND agent='codex' AND execution_host='local' AND coalesce(wsl_distro,'')='' LIMIT 2`)
    const read=threads.prepare('SELECT model,reasoning_effort AS effort FROM threads WHERE id=?')
    const countChildren=childActivityReader(threads,codexHome)
    for (const item of missing) {
      const ids=linkedThreads.has(item.id) ? [{id:linkedThreads.get(item.id)}] : resolve?.all(item.id) || []
      if (ids.length!==1) continue
      if (!item.model) {
        const info=read.get(ids[0].id)
        item.model=label(info?.model)
        item.effort=label(info?.effort)
      }
      if (needsActivity(item)) {
        item.internalRunning=countChildren(ids[0].id)
        if (item.internalRunning && item.agentWaitTool) item.agentWait=true
      }
    }
  } catch { /* unsupported providers keep their agent label */ }
  finally { links?.close(); threads?.close() }
}

// A previously saved card can outlive its chat tab. Match it to Orca's workspace
// identifier, never to a project name such as "Bots".
export function savedWorkspaces(ids,profile=process.env.ORCA_USER_DATA_PATH) {
  const matches=new Map()
  if (!ids.length || !profile) return matches
  let db
  try {
    db=readOnly(join(profile,'agent-session-domain.db'))
    if (!db) return matches
    const q=db.prepare(`SELECT json_extract(record_json,'$.location.workspaceId') AS workspace
      FROM agent_session_records WHERE session_id=? AND json_extract(record_json,'$.location.executionHostId')='local' LIMIT 2`)
    for (const id of ids) {
      const rows=q.all(id)
      if (rows.length===1 && typeof rows[0].workspace==='string' && rows[0].workspace)
        matches.set(id,rows[0].workspace)
    }
  } catch { /* This Orca version may not expose local session metadata. */ }
  finally { db?.close() }
  return matches
}

export function savedBotIds(ids,worktrees,profile=process.env.ORCA_USER_DATA_PATH) {
  const botWorkspaces=new Set(worktrees.filter(w=>w.hostId==='local' && (w.bot||w.botHome)).map(w=>w.worktreeId))
  if (!botWorkspaces.size) return []
  const saved=savedWorkspaces(ids,profile)
  return ids.filter(id=>botWorkspaces.has(saved.get(id)))
}

export function terminalFor(item,terminals) {
  const matches=terminals.filter(t=>t.worktreeId===item.worktreeId &&
    t.tabId+':'+t.leafId===item.key && t.executionHostId==='local' &&
    t.connected && t.writable && t.handle && t.incarnationId && !t.orphaned)
  return matches.length===1 ? matches[0] : null
}
export function bindTerminals(sessions,terminals) {
  for (const item of sessions.values()) {
    if (item.kind!=='terminal' || !item.key || !item.since || item.status!=='working') continue
    const t=terminalFor(item,terminals)
    if (t) item.stopToken=digest([item.id,item.key,item.since,t.handle,t.incarnationId])
  }
}

export async function interrupt(orca,item,token,run,signal) {
  const stale=()=>new Error('세션이나 실행 중인 작업이 바뀌었어요. 새로고침 후 다시 확인해 주세요.')
  const granted=cap=>orca.grantedCapabilities?.includes(cap)
  if (!item?.key || item.kind!=='terminal' || item.status!=='working' || !token || token!==item.stopToken || signal?.aborted) throw stale()
  if (!granted('terminal:send')) throw new Error('터미널 중단 권한이 없습니다.')
  const {terminals}=await run('terminal','list','--limit','10000')
  const t=terminalFor(item,terminals)
  if (!t || digest([item.id,item.key,item.since,t.handle,t.incarnationId])!==token || signal?.aborted ||
    item.status!=='working' || item.stopToken!==token) throw stale()
  const result=await run('terminal','send','--terminal',t.handle,'--interrupt')
  const receipt=result?.send ?? result
  if (!receipt || receipt.accepted===false || receipt.sent===false) throw stale()
  return {message:'현재 작업에 중단을 요청했어요.'}
}
