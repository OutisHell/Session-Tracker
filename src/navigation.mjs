import { cli } from '../skill/task-tracker/scripts/tasks.mjs'
import { worktreeKey } from './model.mjs'

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))

// A cold workspace may be missing from the first list or refuse its first open.
// Re-read the host inventory, without ever falling through to a different ID.
export async function openWorkspace(orca,item,signal,acceptHost,current=()=>true) {
  const allowed=()=>!signal?.aborted && current()
  let target
  for (const delay of [0,250]) {
    if (delay) await wait(delay)
    if (!allowed()) break
    const response=await orca.host.call('workspace.list',{}, {signal}).catch(()=>null)
    if (!Array.isArray(response?.workspaces)) continue
    const workspaces=response.workspaces.filter(w=>w.id && acceptHost(w.hostId))
    let matches=item.workspaceOnly ?
      workspaces.filter(w=>{
        const key=worktreeKey(w.id)
        return key===item.workspaceOnly || key===item.hostWorkspaceKey
      }) :
      workspaces.filter(w=>w.id===item.worktreeId || w.id===item.selector)
    if (!matches.length && item.path) matches=workspaces.filter(w=>w.path===item.path)
    if (!matches.length) continue
    if (matches.length!==1 || (target && target!==matches[0].id) || !allowed()) break
    target=matches[0].id
    const result=await orca.host.call('workspace.open',{workspaceId:target},{signal}).catch(()=>null)
    if (result?.opened) return {exact:false,level:'info',message:'워크스페이스로 이동했어요. 현재 탭에는 다른 세션이 표시될 수 있어요.'}
  }
  throw new Error(target?'워크스페이스를 열지 못했습니다.':'워크스페이스를 하나로 특정하지 못했습니다.')
}

async function focusTerminal(run,worktreeId,key,signal) {
  const {terminals}=await run('terminal','list','--limit','10000')
  const matches=terminals.filter(t=>t.worktreeId===worktreeId && (!t.executionHostId || t.executionHostId==='local') &&
    t.tabId+':'+t.leafId===key && t.handle && !t.orphaned && t.connected!==false)
  if (matches.length!==1 || signal?.aborted) return false
  const result=await run('terminal','switch','--terminal',matches[0].handle)
  return result.navigated===true
}

export async function openSession(orca, item, signal, run = cli) {
  if ((!item?.key && !item?.workspaceOnly) || signal?.aborted) throw new Error('이 세션을 하나로 특정할 수 없습니다.')
  if (item.kind==='terminal' && item.key && await focusTerminal(run,item.worktreeId,item.key,signal).catch(()=>false))
    return {exact:true}
  const opened=await openWorkspace(orca,item,signal,host=>!host || host==='local')
  if (item.kind==='chat') return opened

  // Restoring a terminal can change both its pane key and handle. Never reuse
  // the old pane after waking the workspace, even when it is still listed.
  for (const delay of [150,350,700]) {
    await wait(delay)
    if (signal?.aborted) break
    // Some Orca builds return no places from agent show even for a visible
    // terminal. The local agent list includes the actual pane assignment.
    const snapshot=await run('agent','list').catch(()=>null)
    if (!Array.isArray(snapshot?.agents) || snapshot.truncated) break
    const places=snapshot.agents.filter(a=>a.orcaSessionId?.replace(/^orca_session_id:/,'')===item.id)
    if (!places.length) continue
    const [place]=places
    if (places.length!==1 || place.kind!=='terminal' || place.hostId!=='local' || !place.worktreeId ||
        (item.workspaceOnly ? worktreeKey(place.worktreeId)!==item.workspaceOnly : place.worktreeId!==item.worktreeId) ||
        !place.paneKey || signal?.aborted) break
    if (await focusTerminal(run,place.worktreeId,place.paneKey,signal).catch(()=>false)) return {exact:true}
  }
  return opened
}
