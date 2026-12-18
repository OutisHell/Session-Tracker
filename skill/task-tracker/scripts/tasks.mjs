import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, isAbsolute } from 'node:path'
import { promisify } from 'node:util'
import { currentPath } from './location.mjs'

export const tasksPath = currentPath()
const exec = promisify(execFile)

function executable() {
  const supplied = process.env.ORCA_CLI_COMMAND
  if (supplied && isAbsolute(supplied)) return supplied
  const bin = process.platform === 'win32' ? 'orca.exe' : 'orca'
  const candidates = [
    join(dirname(process.execPath), 'resources', 'bin', bin),
    join(process.resourcesPath || dirname(process.execPath), 'bin', bin),
    join(process.env.LOCALAPPDATA || homedir(), 'Programs', 'orca', 'resources', 'bin', bin),
    '/Applications/Orca.app/Contents/Resources/bin/orca'
  ]
  return candidates.find(p => isAbsolute(p) && existsSync(p)) || (process.platform === 'linux' ? 'orca-ide' : bin)
}

export async function cli(...args) {
  return cliAt('local',...args)
}

export async function cliAt(id,...args) {
  const discovery=id===null && args.length===2 && args[0]==='environment' && args[1]==='list'
  if (!discovery && (!validId(id) || id.startsWith('-'))) throw new Error('Invalid environment')
  const target=discovery ? [] : [id!=='local' && args[0]==='orchestration'?'--on':'--environment',id]
  const { stdout } = await exec(executable(), [...args, ...target, '--json'], {
    windowsHide: true, timeout: 20000, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8'
  })
  const reply = JSON.parse(stdout)
  if (!reply.ok || !reply.result) throw new Error('오르카 응답을 확인하지 못했습니다.')
  return reply.result
}

export function validId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(id)
}

export function containsSecret(text) {
  return /\b(?:sk-[a-z0-9_-]{16,}|gh[pousr]_[\w-]{15,}|Bearer\s+\S+)|(?:password|token|secret|api[_-]?key|비밀번호)\s*[:=]\s*\S+/i.test(text)
}
export function summary(text) {
  const value = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''
  if (!value || value.length > 140) throw new Error('업무를 1~140자로 적어 주세요.')
  return value
}

async function readTask(dir,name) {
  try {
    const row=JSON.parse(await readFile(join(dir,name),'utf8'))
    if (!validId(row.id) || name!==row.id+'.json' || !validId(row.version) ||
        !Number.isSafeInteger(row.registered) || typeof row.project!=='string' ||
        typeof row.workspace!=='string' || typeof row.agent!=='string') return null
    return {id:row.id,title:summary(row.title),version:row.version,registered:row.registered,
      origin:['title','agent','bulk','fallback'].includes(row.origin)?row.origin:'manual',
      ...(validId(row.restoredFrom)?{restoredFrom:row.restoredFrom}:{}),
      project:row.project,workspace:row.workspace,agent:row.agent}
  } catch {return null}
}
export async function readTasks(dir = tasksPath,ids) {
  if (ids) {
    const rows=await Promise.all([...new Set(ids)].filter(validId).map(id=>readTask(dir,id+'.json')))
    return {tasks:rows.filter(Boolean),skipped:0}
  }
  let names
  try { names = await readdir(dir) } catch (error) {
    if (error.code === 'ENOENT') return { tasks: [], skipped: 0 }
    throw error
  }
  const files=names.filter(name=>name.endsWith('.json')), tasks=[]
  for (let i=0;i<files.length;i+=24) {
    const batch=await Promise.all(files.slice(i,i+24).map(name=>readTask(dir,name)))
    tasks.push(...batch.filter(Boolean))
  }
  return {tasks,skipped:files.length-tasks.length}
}

export async function register(session, text, dir = tasksPath, origin = 'manual') {
  const id = session.id
  if (!validId(id)) throw new Error('오르카 세션 ID를 확인하지 못했습니다.')
  const task = { id, title: summary(text), origin, project: session.project || '', workspace: session.workspace || '',
    agent: session.agent || '', version: randomUUID(), registered: Date.now() }
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const tmp = join(dir, task.version + '.tmp')
  try {
    await writeFile(tmp, JSON.stringify(task) + '\n', { flag: 'wx', mode: 0o600 })
    await rename(tmp, join(dir, id + '.json'))
    // Explicit re-registration starts a new assignment in the same journal.
    await rm(join(dir,id+'.archive'),{force:true})
  } finally { await rm(tmp, { force: true }) }
  return task
}

export async function currentSession(env = process.env, run = cli) {
  const id = env.ORCA_AGENT_SESSION_ID?.replace(/^orca_session_id:/, '')
  const handle = env.ORCA_TERMINAL_HANDLE
  if (!id && !handle) throw new Error('오르카의 로컬 채팅 또는 터미널에서 실행해 주세요.')
  let matches
  if (id) {
    if (!validId(id)) throw new Error('채팅 ID를 확인하지 못했습니다.')
    const shown = await run('agent', 'show', id)
    matches = shown.places?.filter(p => p.orcaSessionId === id)
  } else {
    const { terminals } = await run('terminal', 'list', '--limit', '10000')
    const term = terminals.filter(t => t.handle === handle && t.tabId && t.leafId)
    if (term.length !== 1) throw new Error('현재 터미널을 찾지 못했습니다.')
    const [t] = term
    const { agents } = await run('agent', 'list')
    matches = agents.filter(a => a.kind === 'terminal' && a.worktreeId === t.worktreeId &&
      a.paneKey === t.tabId + ':' + t.leafId)
  }
  if (matches?.length !== 1 || matches[0].hostId !== 'local' || !validId(matches[0].orcaSessionId))
    throw new Error('현재 로컬 세션을 하나로 특정하지 못했습니다.')
  const a = matches[0]
  return { id: a.orcaSessionId, project: a.repo, workspace: a.workspace, agent: a.agent, label: a.title }
}
