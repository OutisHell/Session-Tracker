import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join, win32 } from 'node:path'
import { readOnly } from './session-info.mjs'

const normalized=p=>win32.normalize(p.replace(/^\\\\\?\\/,'')).toLowerCase()
const executable={mjs:/^(?:node|bun|deno)\.exe$/i,cjs:/^(?:node|bun)\.exe$/i,
  js:/^(?:node|bun|deno)\.exe$/i,ts:/^(?:node|bun|deno|tsx)\.exe$/i,
  py:/^python(?:w|[\d.]+)?\.exe$/i,ps1:/^(?:powershell|pwsh)\.exe$/i}

// Read only the process receipts of PowerShell launches in this chat's
// current workspace and epoch. No command from the journal is executed.
export function launchCandidates({command,output,cwd,started,duration},session) {
  if (typeof command!=='string' || typeof output!=='string' || !cwd || !session.path ||
      normalized(cwd)!==normalized(session.path) || !Number.isSafeInteger(started) ||
      !Number.isFinite(duration) || duration<0 || duration>3600000) return []
  const launches=command.match(/\bStart-Process\b[^\r\n;|]*/gi)
  if (launches?.length!==1 || !/-PassThru\b/i.test(launches[0]) || !/\.Id\b|(?:ExpandProperty|Select-Object)\s+Id\b/i.test(command)) return []
  const args=launches[0].split(/-ArgumentList\s+/i)[1]?.split(/\s+-(?:WindowStyle|WorkingDirectory|RedirectStandard\w+|PassThru|NoNewWindow|Wait|FilePath)\b/i)[0]
  if (!args || /-Wait\b/i.test(launches[0])) return []
  const script=args.match(/(?:^|[\s"',])((?:[A-Za-z]:)?[\w./\\\p{L} -]*?\.(mjs|cjs|js|ts|py|ps1))(?=$|[\s"',])/iu)
  if (!script) return []
  const target=normalized(script[1].trim().replaceAll('\\\\','\\'))
  const pids=new Set()
  for (const line of output.split(/\r?\n/)) {
    const match=/^\s*(?:(?:pid|id|processid)\s*[:=]\s*)?(\d{1,10})\s*$/i.exec(line)
    if (match && +match[1]>0 && +match[1]<=4294967295) pids.add(+match[1])
  }
  if (pids.size>8) return []
  return [...pids].map(pid=>({pid,started,until:started+duration,script:target,ext:script[2].toLowerCase()}))
}

export function verifiedLaunch(job,proc) {
  if (!proc || proc.pid!==job.pid || !Number.isFinite(proc.started) ||
      proc.started<job.started-250 || proc.started>job.until+250 ||
      !executable[job.ext]?.test(proc.name) || typeof proc.command!=='string') return false
  const tokens=proc.command.match(/"[^"]+"|[^\s"]+/g) || []
  return tokens.slice(1).some(token=>normalized(token.replace(/^"|"$/g,''))===job.script)
}

// The query is constant. Its input is a comma-separated list of positive
// integers, never a command line or any other text from the session.
const queryScript=`
  $ErrorActionPreference='Stop'
  [Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
  while ($null -ne ($line=[Console]::ReadLine())) {
    if ($line -notmatch '^[0-9]{1,10}(,[0-9]{1,10}){0,47}$') { break }
    $filter=($line.Split(',') | ForEach-Object { 'ProcessId='+[uint32]$_ }) -join ' OR '
    $rows=@(Get-CimInstance -ClassName Win32_Process -Filter $filter -Property ProcessId,Name,CreationDate,CommandLine | ForEach-Object {
      [pscustomobject]@{pid=$_.ProcessId;name=$_.Name;started=([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds();command=$_.CommandLine}
    })
    [Console]::WriteLine((ConvertTo-Json -InputObject $rows -Compress))
  }`

// Reuse a single hidden reader across polls instead of starting PowerShell
// every five seconds. Closing the pipe (including worker exit) ends the reader.
export function windowsProbe() {
  let current, idle
  function close() {
    clearTimeout(idle)
    current?.child.stdin.end()
    current=undefined
  }
  function open() {
    const shell=join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
    const child=spawn(shell,['-NoLogo','-NonInteractive','-NoProfile','-Command',queryScript],
      {windowsHide:true,stdio:['pipe','pipe','ignore']})
    const lines=createInterface({input:child.stdout})
    const reader={child,lines}
    const ended=()=>{
      if (current===reader) close()
      lines.close()
    }
    child.on('error',ended)
    child.stdin.on('error',ended)
    child.on('close',ended)
    return reader
  }
  async function probe(ids) {
    clearTimeout(idle)
    const {child,lines}=current??=open()
    const results=[]
    try {
      for (let i=0;i<ids.length;i+=48) {
        const batch=ids.slice(i,i+48)
        if (!batch.every(n=>Number.isSafeInteger(n) && n>0 && n<=4294967295)) throw Error('PID')
        const response=await new Promise((resolve,reject)=>{
          const fail=()=>finish(null)
          const finish=line=>{
            clearTimeout(timer)
            lines.off('close',fail)
            lines.off('line',finish)
            if (line===null) reject(Error('process query unavailable'))
            else resolve(line)
          }
          const timer=setTimeout(fail,5000)
          lines.once('close',fail)
          lines.once('line',finish)
          child.stdin.write(batch.join(',')+'\n')
        })
        results.push(...JSON.parse(response))
      }
      idle=setTimeout(close,20000)
      idle.unref()
      return results
    } catch(e) {close();throw e}
  }
  probe.close=close
  return probe
}

function queryLaunches(db) {
  return db.prepare("WITH recent AS ("+
    "SELECT i.payload_json AS p FROM journal_chat_state c JOIN journal_items i "+
    "ON i.session_id=c.session_id AND i.epoch=c.epoch "+
    "WHERE c.session_id=? AND c.workspace_id=? AND i.root=1 AND i.kind='tool-call' "+
    "AND i.lifecycle_state='completed' ORDER BY i.ordinal DESC LIMIT 256) "+
    "SELECT json_extract(p,'$.observedAt') AS started,json_extract(p,'$.body.durationMs') AS duration,"+
    "json_extract(p,'$.body.input.command') AS command,json_extract(p,'$.body.input.cwd') AS cwd,"+
    "json_extract(p,'$.body.output.head') AS output FROM recent "+
    "WHERE instr(lower(p),'start-process')>0 AND json_valid(p) AND json_extract(p,'$.body.name')='shell'")
}

// Keep bounded launch identities in worker memory only. Once a PID exits or
// is reused, it can no longer count towards the old session's running state.
export function createBackgroundMonitor({profile=process.env.ORCA_USER_DATA_PATH,
  platform=process.platform,probe=windowsProbe()}={}) {
  const cache=new Map()
  const monitor=async (sessions,registered)=>{
    if (platform!=='win32' || !profile) return
    let db,query
    const pending=new Map(), ids=new Set()
    for (const id of cache.keys()) if (!registered.has(id) || !sessions.has(id)) cache.delete(id)
    try {
      for (const s of sessions.values()) {
        if (!registered.has(s.id) || s.kind!=='chat' || !s.key || !s.path || s.status==='working') continue
        const stamp=JSON.stringify([s.worktreeId,s.key,s.since,s.status])
        let entry=cache.get(s.id)
        if (entry?.stamp!==stamp) {
          db??=readOnly(join(profile,'agent-session-domain.db'))
          if (!db) break
          query??=queryLaunches(db)
          const rows=query.all(s.id,s.worktreeId)
          entry={stamp,jobs:rows.flatMap(r=>launchCandidates(r,s))}
          cache.set(s.id,entry)
        }
        if (entry.jobs.length) {
          pending.set(s,entry)
          for(const job of entry.jobs) ids.add(job.pid)
        }
      }
    } catch { /* Optional local metadata may be absent on a different Orca version. */ }
    finally { db?.close() }
    if (!ids.size) {probe.close?.(); return}
    let processes
    try {processes=new Map((await probe([...ids])).map(p=>[p.pid,p]))}
    catch {
      for (const [s,entry] of pending) if (entry.verified) s.backgroundUnknown=true
      return
    }
    for (const [s,entry] of pending) {
      entry.jobs=entry.jobs.filter(job=>verifiedLaunch(job,processes.get(job.pid)))
      s.backgroundRunning=new Set(entry.jobs.map(j=>j.pid)).size
      entry.verified=!!s.backgroundRunning
    }
    if (![...pending.values()].some(entry=>entry.verified)) probe.close?.()
  }
  monitor.close=()=>{cache.clear();probe.close?.()}
  return monitor
}
