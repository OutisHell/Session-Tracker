import { setTimeout as wait } from 'node:timers/promises'
import desktop from '../vendor/desktop.cjs'
import { cli } from '../skill/task-tracker/scripts/tasks.mjs'

function matchingTab(snapshot, item) {
  if (snapshot?.worktree !== item.worktreeId || !Array.isArray(snapshot.tabs)) return null
  const matches = snapshot.tabs.filter(t => t.type === 'agent-session' && t.sessionId === item.id)
  const id = matches.length === 1 && matches[0].id
  return id && snapshot.tabs.filter(t => t.id === id).length === 1 ? id : null
}

export async function selectChat(item, read, signal) {
  const worktree = item.selector
  const list = () => read('session.tabs.list', { worktree }, 2500, signal)
  const before = await list()
  const tabId = matchingTab(before, item)
  if (!tabId || signal?.aborted) return false
  await read('session.tabs.activate', { worktree, tabId, navigation: 'host', intent: 'user' }, 3000, signal)
  for (const ms of [60, 120, 220, 400]) {
    await wait(ms, undefined, { signal })
    const after = await list()
    if (matchingTab(after, item) !== tabId) return false
    if (after.activeTabId === tabId) return true
  }
  return false
}

export async function openSession(orca, item, signal, run = cli, connect = desktop.connectLocal) {
  if (!item?.key || signal?.aborted) throw new Error('이 세션을 하나로 특정할 수 없습니다.')
  const { host } = orca
  if (item.kind === 'terminal') {
    const { terminals } = await run('terminal', 'list', '--limit', '10000')
    const matches = terminals.filter(t => t.worktreeId === item.worktreeId &&
      t.tabId + ':' + t.leafId === item.key && t.handle && !t.orphaned)
    if (matches.length === 1 && !signal?.aborted) {
      const result = await run('terminal', 'switch', '--terminal', matches[0].handle)
      if (result.navigated === true) return { exact: true }
    }
  }
  const { workspaces } = await host.call('workspace.list', {}, { signal })
  const local = workspaces.filter(w => !w.hostId || w.hostId === 'local')
  let matches = local.filter(w => w.id === item.worktreeId || w.id === item.selector)
  if (!matches.length && item.path) matches = local.filter(w => w.path === item.path)
  if (matches.length !== 1 || signal?.aborted) throw new Error('워크스페이스를 하나로 특정하지 못했습니다.')
  const workspaceId = matches[0].id
  const { opened } = await host.call('workspace.open', { workspaceId }, { signal })
  if (!opened) throw new Error('워크스페이스를 열지 못했습니다.')
  if (item.kind === 'chat' && await orca.settings.get('directChat') !== false) {
    try {
      const allowed = () => !signal?.aborted && ['agent:read', 'workspace:read', 'workspace:write']
        .every(cap => orca.grantedCapabilities.includes(cap))
      const { read } = await connect(allowed)
      // Wait for the desktop's actual workspace switch; do not act on a later user selection.
      for (const ms of [0, 100, 200, 400, 700]) {
        if (ms) await wait(ms, undefined, { signal })
        const ctx = await host.call('workspace.readContext', undefined, { signal })
        if (ctx?.workspaceId !== workspaceId) continue
        if (await selectChat(item, read, signal)) {
          const current = await host.call('workspace.readContext', undefined, { signal })
          if (current?.workspaceId === workspaceId) return { exact: true }
        }
        break
      }
    } catch { /* A host without the local desktop connection still has workspace navigation. */ }
  }
  return { exact: false, message: '탭 선택을 확인하지 못했어요. 워크스페이스에서 세션을 선택해 주세요.' }
}
