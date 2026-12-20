import { cli } from '../skill/task-tracker/scripts/tasks.mjs'

export async function openSession(orca, item, signal, run = cli) {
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
  return { exact: false, message: '탭 선택을 확인하지 못했어요. 워크스페이스에서 세션을 선택해 주세요.' }
}
