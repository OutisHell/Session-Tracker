import { validId } from '../skill/task-tracker/scripts/tasks.mjs'
import { createHash } from 'node:crypto'

const failures = new Set(['cancellation', 'interruption', 'failure', 'superseded', 'unconfirmed'])
export function agentState(agent) {
  const main = agent.mainAgent
  const state = main?.state || agent.state
  const since = main?.stateStartedAt || agent.stateStartedAt || agent.receivedAt || 0
  const problem = state === 'done' && (agent.interrupted || failures.has(main?.outcome))
  const status = problem ? 'failed' : ['working', 'blocked', 'waiting', 'done'].includes(state) ? state : 'unknown'
  return { status, since }
}

// Native chat exposes children (including commands), terminals expose subagents.
// They are activity of this one pane, never independent task or navigation IDs.
function internalWork(agent) {
  const live = agent.subagentObservation === 'live'
  const active = new Set(), needs = new Set()
  if (live) {
    for (const [key, entries] of [['children',agent.children],['subagents',agent.subagents]]) {
      if (!Array.isArray(entries)) continue
      for (const [i,child] of entries.entries()) {
        if (!child || (key==='children' && child.kind!=='agent')) continue
        const id=child.handle?.id || child.id || key+i
        if (child.state==='working') active.add(id)
        if (child.state==='waiting' || child.state==='blocked') needs.add(id)
      }
    }
  }
  // Some hosts report a combined state before the child list is available.
  // A background command by itself is reported as monitoring, not agent work.
  const combined = agent.subagentObservation!=='unverifiable' && agent.mainAgent?.state==='done' &&
    agent.state==='working' && agent.workingMode!=='monitoring' &&
    !agent.children?.length && !agent.subagents?.length
  const agentWaitTool=/(?:^|[.])wait_(?:for_)?agents?$/.test(agent.toolName || '')
  return { internalRunning:active.size, internalNeeds:needs.size, combinedWorking:combined, agentWaitTool,
    agentWait:live && active.size>0 && agentWaitTool,
    combinedNeeds:agent.subagentObservation!=='unverifiable' && agent.mainAgent?.state==='done' &&
      ['waiting','blocked'].includes(agent.state) ? agent.state : '' }
}

// Keep the main turn's own status and timestamp intact for interrupt validation.
export function activityFor(session) {
  const main=session?.status || 'missing'
  if (main==='missing' || main==='ambiguous') return {status:main,busy:false}
  const running=session.internalRunning || 0, needs=session.internalNeeds || 0
  const background=session.backgroundRunning || 0
  const busy=main==='working' || running>0 || !!session.combinedWorking || background>0 || !!session.backgroundUnknown
  if (main==='blocked' || main==='failed' || (main==='waiting' && !session.agentWait)) return {status:main,busy}
  if (needs) return {status:'waiting',busy,detail:'내부 에이전트 확인 필요'}
  if (session.combinedNeeds && !(session.combinedNeeds==='waiting' && session.agentWait))
    return {status:session.combinedNeeds,busy}
  if (session.backgroundUnknown && !running && main!=='working')
    return {status:'unknown',busy,detail:'백그라운드 확인 불가'}
  if (background && !running && main!=='working')
    return {status:'working',busy,detail:background===1?'백그라운드 실행 중':'백그라운드 실행 중 '+background+'개'}
  if (busy) return {status:'working',busy,detail:running ? '내부 작업 중 '+running+'개' :
    session.combinedWorking ? '내부 작업 중' : ''}
  return {status:main,busy}
}

// Orca's worktree IDs may contain local paths. Use opaque keys in the chooser.
const pickerKey=value=>createHash('sha256').update(value).digest('hex').slice(0,24)
export const worktreeKey=(id,namespace='')=>pickerKey(namespace+'tree:'+id)
// Only keep display metadata, never a transcript, prompt, tool input or last reply.
export function inventory(snapshot, worktrees = [], source = null) {
  if (!Array.isArray(snapshot?.worktrees) || snapshot.truncated) throw new Error('incomplete inventory')
  const sessions = new Map()
  for (const w of snapshot.worktrees) {
    if (w.hostId !== 'local' || !w.worktreeId || w.isArchived) continue
    if (source ? w.environment?.id!==source.id || (w.address?.environment && w.address.environment!==source.id)
               : w.environment?.id && w.environment.id!=='local') continue
    const namespace=source ? source.key+':' : ''
    const address=typeof w.address?.worktree==='string' ? w.address.worktree : ''
    const identity=typeof w.identity?.key==='string' && w.identity.key ? 'identity:'+w.identity.key : ''
    const selector=address || identity || (source ? '' : w.worktreeId.startsWith('folder:') ? w.worktreeId : 'id:'+w.worktreeId)
    const tree={
      ...(source ? {remote:source.name} : {}),
      repoId:!source && validId(w.repoId) ? w.repoId : '',
      projectKey:pickerKey(namespace+(w.repoId ? 'project:'+w.repoId : 'folder:'+w.worktreeId)),
      worktreeKey:worktreeKey(w.worktreeId,namespace),
      // The host can list this same worktree by identity instead of its CLI ID.
      // Keep the alias in the current snapshot only, including for empty trees.
      ...(!source && selector.startsWith('identity:') ? {hostWorkspaceKey:worktreeKey(selector)} : {}),
      project:w.repo || w.displayName || '로컬 프로젝트',
      workspace:w.displayName || w.branch || '기본 워크트리',
      branch:w.branch || '', bot:!!(w.bot || w.botHome)
    }
    worktrees.push(tree)
    for (const a of w.agents || []) {
      const sessionId = a.orcaSessionId?.replace(/^orca_session_id:/, '')
      if (!validId(sessionId) || !a.paneKey || !w.worktreeId) continue
      const id=source ? pickerKey(namespace+sessionId)+'_remote_'+source.key : sessionId
      const item = {
        ...(source ? {remote:source.name,route:{id:source.id,sessionId}} : {}),
        id, key: a.paneKey, worktreeId: w.worktreeId, project: w.repo || '', path: w.path, bot:tree.bot,
        projectKey:tree.projectKey, worktreeKey:tree.worktreeKey,
        repoId:tree.repoId,
        selector,
        workspace: w.displayName || '', agent: a.agentType || '', kind: a.paneKey.startsWith('structured-agent-session-') ? 'chat' : 'terminal',
        label: (a.displayName || a.conversationName || a.taskTitle || a.activity?.title || id).slice(0, 140),
        ...agentState(a), ...internalWork(a)
      }
      if (sessions.has(id)) {
        sessions.set(id, { ...item, status: 'ambiguous', key: null })
      } else sessions.set(id, item)
    }
  }
  return sessions
}

export function applyEvent(sessions, event) {
  const items = [...sessions.values()].filter(s => s.key === event.paneKey &&
    (!event.workspaceId || event.workspaceId === s.worktreeId || event.workspaceListId === s.worktreeId))
  if (items.length !== 1) return false
  const session = items[0]
  const next = agentState(event)
  if (next.since < session.since) return false
  if (next.since!==session.since || next.status!==session.status) {
    delete session.stopToken
  }
  // Status events omit the child list. Keep a live observation until a new
  // snapshot supersedes it, unless this is a different main turn.
  const info=internalWork(event)
  if (!event.subagentObservation && !(next.status==='working' && next.since>session.since)) {
    info.internalRunning=session.internalRunning || 0
    info.internalNeeds=session.internalNeeds || 0
    info.agentWait=session.agentWait && session.since===next.since
  }
  Object.assign(session,next,info)
  return true
}

const reasons = {
  working: '작업 중', waiting: '답변 필요', blocked: '승인·입력 필요', done: '응답 종료',
  failed: '실패·중단', unknown: '상태 미확인', missing: '세션 미연결', ambiguous: '여러 위치에서 열림'
}

export function cardFor(task, session, completion, resumeDone = true) {
  const {status,busy,detail}=activityFor(session)
  const since = session?.since || 0
  const complete = !!completion && ((!resumeDone && ['agent','title'].includes(task.origin)) || completion.version === task.version) && (!resumeDone ||
    (!busy && (!since || since <= completion.at)))
  return {
    ...task, project: session?.project || task.project, workspace: session?.workspace || task.workspace,
    repoId:session?.repoId || '',
    ...(session?.remote ? {remote:session.remote,offline:!!session.offline,remoteSessionId:session.route?.sessionId} : {}),
    agent: session?.agent || task.agent, label: session?.label || '', kind: session?.kind || '',
    status, reason:detail || reasons[status], since, canOpen: !!session?.key,
    mainStatus:session?.status || 'missing', busy, internalRunning:session?.internalRunning || 0,
    internalNeeds:session?.internalNeeds || 0,
    backgroundRunning:session?.backgroundRunning || 0,backgroundUnknown:!!session?.backgroundUnknown,
    model:session?.model || '', effort:session?.effort || '', bot:!!session?.bot,
    stopToken:session?.status==='working' && session.key ? session.stopToken || '' : '',
    lane: complete ? 'complete' : status === 'working' ? 'working' : 'waiting',
    time: complete ? completion.at : Math.max(task.registered, since)
  }
}

export function groupCards(tasks, sessions, links, completions, resumeDone = true, pins = new Set(), holds = new Map()) {
  const cards = new Map(tasks.map(t => [t.id,cardFor(t,sessions.get(t.id),completions.get(t.id),resumeDone)]))
  for (const row of cards.values()) row.pinned=pins.has(row.id)
  const nested = new Set()
  for (const { id, parent, at } of links.values()) {
    const child = cards.get(id), root = cards.get(parent)
    if (!root || !child || links.has(parent)) continue
    nested.add(id)
    ;(root.children ??= []).push({ ...child, linkedAt:at })
  }
  const result = []
  for (const row of cards.values()) {
    if (nested.has(row.id)) continue
    const children = row.children || []
    const saved=holds.get(row.id)
    const hold=saved?.version===row.version ? saved : null
    // Orca can briefly expose a disposable chat. Keep its record for reconnection,
    // without filling the board with unactionable automatic cards after it closes.
    if (row.status==='missing' && !row.offline && row.origin==='title' && !row.pinned && !children.length && !completions.get(row.id) && !hold) continue
    if (children.length) {
      children.sort(sortCards)
      const group = [row,...children]
      const newest = Math.max(...group.map(c=>Math.max(c.since,c.linkedAt || 0)))
      row.running = group.filter(c=>c.busy).length
      row.needs = group.filter(c=>['blocked','waiting','failed'].includes(c.status)).length
      // A finished child turn alone never blocks its coordinator.
      if (row.lane !== 'complete' || (resumeDone && (row.running || newest>completions.get(row.id)?.at))) {
        row.lane = row.needs || !row.running ? 'waiting' : 'working'
        row.time = Math.max(row.time,newest)
      }
    }
    // Only the coordinator is filed away. Keep live session details intact so
    // a new turn, including one completed while the board was closed, wins.
    if (hold && row.lane==='waiting' && !row.busy && !row.running &&
        row.since<=hold.at && children.every(child=>child.since<=hold.at)) {
      row.lane='held'
      row.time=hold.at
    }
    result.push(row)
  }
  return result.sort(sortCards)
}

export function sortCards(a, b) {
  if (!!a.pinned!==!!b.pinned) return a.pinned ? -1 : 1
  const priority = { blocked: 0, waiting: 0, failed: 1, done: 2 }
  if (a.lane === 'waiting' && b.lane === 'waiting') {
    const delta = (a.needs ? 0 : priority[a.status] ?? 3) - (b.needs ? 0 : priority[b.status] ?? 3)
    if (delta) return delta
  }
  return b.time - a.time || a.id.localeCompare(b.id)
}
