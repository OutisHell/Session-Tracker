import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join, isAbsolute } from 'node:path'
import { existsSync, readdirSync } from 'node:fs'
import desktop from '../vendor/desktop.cjs'
import { childActivityReader } from './codex-activity.mjs'

const require = createRequire(import.meta.url)
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const label = value => typeof value==='string' && /^[\w./:+@ -]{1,100}$/.test(value) ? value : ''
export function readOnly(file) {
  if (!isAbsolute(file) || !existsSync(file)) return null
  const {DatabaseSync} = require('node:sqlite')
  return new DatabaseSync(file,{readOnly:true,allowExtension:false})
}

// Only project model, effort, activity and identifiers needed for an exact turn.
// A missing profile or an unknown schema disables that feature, never guesses a model.
export function enrichSessions(sessions, {profile=process.env.ORCA_USER_DATA_PATH,
  codexHome=process.env.CODEX_HOME || join(homedir(),'.codex'), chatControl=true, tracked}={}) {
  if (!profile || !isAbsolute(profile)) return
  let db,links,threads
  const linkedThreads=new Map()
  try {
    db=readOnly(join(profile,'agent-session-domain.db'))
    const info=db?.prepare(`SELECT json_extract(record_json,'$.options.model') AS model,
      json_extract(record_json,'$.options.effort') AS effort,
      json_extract(record_json,'$.providerHandleChain[#-1].handle.threadId') AS threadId,
      json_extract(record_json,'$.lastTurn.at') AS started,
      json_extract(record_json,'$.lease.runtimeFence') AS fence
      FROM agent_session_records WHERE session_id=?
        AND json_extract(record_json,'$.location.executionHostId')='local'
        AND json_extract(record_json,'$.location.workspaceId')=?`)
    let turn
    for (const item of sessions.values()) {
      if (!item.key || item.kind!=='chat') continue
      const row=info?.get(item.id,item.worktreeId)
      if (!row) continue
      item.model=label(row.model)
      item.effort=label(row.effort)
      if (row.threadId) linkedThreads.set(item.id,row.threadId)
      if (!chatControl || item.status!=='working' || !item.since || row.started!==item.since ||
          !Number.isSafeInteger(row.fence)) continue
      try {
        turn ??= db.prepare(`SELECT i.turn_id AS turnId FROM journal_chat_state c
          JOIN journal_items i ON i.session_id=c.session_id AND i.epoch=c.epoch AND i.item_id=c.derived_turn_item_id
          WHERE c.session_id=? AND c.workspace_id=? AND i.owner_fence=? AND i.kind='turn'
            AND i.root=1 AND i.turn_marker=1 AND i.lifecycle_state='running' AND i.turn_completed_at IS NULL`)
        const current=turn.get(item.id,item.worktreeId,row.fence)
        if (typeof current?.turnId!=='string' || !current.turnId) continue
        item.control={turnId:current.turnId,fence:row.fence}
        item.stopToken=digest([item.id,item.key,item.since,item.control])
      } catch { /* keep the model even if the journal changes */ }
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
export function savedBotIds(ids,worktrees,profile=process.env.ORCA_USER_DATA_PATH) {
  const botWorkspaces=new Set(worktrees.filter(w=>w.hostId==='local' && (w.bot||w.botHome)).map(w=>w.worktreeId))
  if (!ids.length || !botWorkspaces.size || !profile) return []
  let db
  try {
    db=readOnly(join(profile,'agent-session-domain.db'))
    const q=db.prepare(`SELECT json_extract(record_json,'$.location.workspaceId') AS workspace
      FROM agent_session_records WHERE session_id=? AND json_extract(record_json,'$.location.executionHostId')='local'`)
    return ids.filter(id=>botWorkspaces.has(q.get(id)?.workspace))
  } catch { return [] } finally { db?.close() }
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

// Orca's local cancel command targets one turn. Its operation id and canonical
// payload digest participate in the host's normal stale-command and replay checks.
export function cancelParams(item) {
  const {turnId,fence}=item.control
  const sessionId=item.id
  const payloadFingerprint=digest({fields:{turnId},method:'agentSession.cancel',sessionId})
  return {turnId,envelope:{sessionId,expectedRuntimeFence:fence,payloadFingerprint,
    clientOperationId:Date.now()+'-'+randomUUID().replaceAll('-','')}}
}
export async function interrupt(orca,item,token,run,signal,connect=desktop.connectLocal) {
  const stale=()=>new Error('세션이나 실행 중인 작업이 바뀌었어요. 새로고침 후 다시 확인해 주세요.')
  const granted=cap=>orca.grantedCapabilities?.includes(cap)
  if (!item?.key || item.status!=='working' || !token || token!==item.stopToken || signal?.aborted) throw stale()
  if (item.kind==='terminal') {
    if (!granted('terminal:send')) throw new Error('터미널 중단 권한이 없습니다.')
    const {terminals}=await run('terminal','list','--limit','10000')
    const t=terminalFor(item,terminals)
    if (!t || digest([item.id,item.key,item.since,t.handle,t.incarnationId])!==token || signal?.aborted ||
      item.status!=='working' || item.stopToken!==token) throw stale()
    const result=await run('terminal','send','--terminal',t.handle,'--interrupt')
    const receipt=result?.send ?? result
    if (!receipt || receipt.accepted===false || receipt.sent===false) throw stale()
  } else if (item.kind==='chat' && item.control && await orca.settings.get('directChat')!==false) {
    const allowed=()=>!signal?.aborted && item.status==='working' && item.stopToken===token &&
      ['agent:read','workspace:read','workspace:write'].every(granted)
    if (!allowed()) throw stale()
    try {
      const {read}=await connect(allowed)
      const reply=await read('agentSession.cancel',cancelParams(item),5000,signal)
      const value=reply?.value ?? reply
      if (!reply || reply.ok===false || value?.cancelled===false ||
        (value?.turnId && value.turnId!==item.control.turnId)) throw stale()
    } catch { throw new Error('현재 응답의 중단을 확인할 수 없어요. 세션으로 이동해 상태를 확인해 주세요.') }
  } else throw stale()
  return {message:'현재 작업에 중단을 요청했어요.'}
}
