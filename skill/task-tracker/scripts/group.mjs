import { cli, currentSession, tasksPath, validId, readTasks } from './tasks.mjs'
import { linkSessions, readLinks, botSessions, readPolicy } from './registry.mjs'

try {
  const [verb,...args] = process.argv.slice(2)
  const main = await currentSession()
  const excluded=(await readPolicy()).excludeBots ? await botSessions() : new Set()
  if (excluded.has(main.id)) throw new Error('봇 세션 제외 설정이 켜져 있어요.')
  const {agents} = await cli('agent','list')
  const live = new Map()
  for (const row of agents) {
    const id = row.orcaSessionId
    if (!validId(id) || row.hostId !== 'local' || !row.paneKey || excluded.has(id)) continue
    live.set(id,live.has(id) ? null : {id,key:row.paneKey,project:row.repo,workspace:row.workspace,
      agent:row.agent,label:row.title})
  }
  const links = await readLinks()
  if (verb === 'list') {
    const titles = new Map((await readTasks()).tasks.map(t=>[t.id,t.title]))
    console.log(JSON.stringify({main:main.id,sessions:[...live.values()].filter(s=>s && s.id!==main.id)
      .map(s=>({id:s.id,project:s.project,workspace:s.workspace,title:titles.get(s.id)||s.label,
        parent:links.get(s.id)?.parent || null}))}))
  } else {
    if (!['add','remove'].includes(verb) || !args.length) throw new Error('list, add <ID...>, remove <ID...> 중 하나를 지정하세요.')
    const ids = [...new Set(args.map(s=>s.replace(/^orca_session_id:/,'')))]
    const result = await linkSessions(tasksPath,live,main.id,verb==='add'?ids:[],verb==='remove'?ids:[])
    console.log(JSON.stringify({main:main.id,linked:result.linked,detached:result.detached}))
  }
} catch (e) {
  console.error(e.code || e instanceof SyntaxError ? '오르카 세션 목록이나 저장소를 확인해 주세요.' : e.message)
  process.exitCode=1
}
