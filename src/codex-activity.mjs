import { closeSync, fstatSync, openSync, readSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative, sep } from 'node:path'

const maxAge=5*60*1000
const tailLimit=1024*1024
const endings=new Set(['task_complete','turn_aborted','task_failed','shutdown_complete'])

// A spawn edge stays open even while the child is idle. Only a structured
// start with no later terminal marker in a recently updated file counts.
function unfinishedTurn(root,{id,file},now) {
  let fd
  try {
    if (!isAbsolute(file) || !/^[a-f0-9-]{36}$/i.test(id)) return false
    const path=realpathSync(file), rel=relative(root,path)
    if (isAbsolute(rel) || rel.startsWith('..'+sep) || !rel.endsWith('-'+id+'.jsonl')) return false
    fd=openSync(path,'r')
    const {mtimeMs,size}=fstatSync(fd)
    if (!size || mtimeMs<now-maxAge || mtimeMs>now+5000) return false
    const bytes=Buffer.alloc(Math.min(size,tailLimit)), offset=size-bytes.length
    if (readSync(fd,bytes,0,bytes.length,offset)!==bytes.length) return false
    const lines=bytes.toString('utf8').split('\n')
    // Ignore a partial first record. Do not infer activity from a torn last one.
    for (let i=lines.length-1;i>=(offset ? 1 : 0);i--) {
      const line=lines[i]
      if (!line.trim() || (!line.includes('"event_msg"') && i<lines.length-1)) continue
      const event=JSON.parse(line)
      if (event?.type!=='event_msg') continue
      const type=event.payload?.type
      if (endings.has(type)) return false
      if (type==='task_started') {
        const at=Date.parse(event.timestamp)
        return !!event.payload.turn_id && Number.isFinite(at) && at<=now+5000
      }
    }
  } catch { /* A missing, rotated or incomplete rollout is not a live observation. */ }
  finally { if (fd!==undefined) closeSync(fd) }
  return false
}

export function childActivityReader(threads,home) {
  let query,root
  return parent=>{
    try {
      query??=threads.prepare("SELECT DISTINCT t.id,t.rollout_path AS file FROM thread_spawn_edges e "+
        "JOIN threads t ON t.id=e.child_thread_id WHERE e.parent_thread_id=? AND e.status='open' "+
        "AND t.archived=0 AND json_valid(t.source) AND "+
        "json_extract(t.source,'$.subagent.thread_spawn.parent_thread_id')=e.parent_thread_id "+
        "ORDER BY t.updated_at_ms DESC LIMIT 32")
      const children=query.all(parent)
      if (!children.length) return 0
      root??=realpathSync(join(home,'sessions'))
      const now=Date.now()
      return children.filter(row=>unfinishedTurn(root,row,now)).length
    } catch { return 0 }
  }
}
