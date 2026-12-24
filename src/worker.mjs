import { watch } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { cli, cliAt, readTasks, register, validId } from '../skill/task-tracker/scripts/tasks.mjs'
import { remoteSources, sourceOf, openRemote } from './remotes.mjs'
import { configRoot, currentPath, defaultPath } from '../skill/task-tracker/scripts/location.mjs'
import { changeStorage, browseFolder } from './storage.mjs'
import { defaults, linkSessions, locked, policy, readLinks, readIndex, saveIndex, removeTasks, recordCompletion, readArchives, changeArchive } from '../skill/task-tracker/scripts/registry.mjs'
import { inventory, applyEvent, groupCards, activityFor, worktreeKey } from './model.mjs'
import { batch, choicesFor, getPreferences, observe } from './registration.mjs'
import { openSession } from './navigation.mjs'
import { enrichSessions, bindTerminals, interrupt, savedWorkspaces } from './session-info.mjs'
import { projectIconCache, readProjectIcons } from './project-icons.mjs'
import { createBackgroundMonitor } from './background-work.mjs'
import { boardLocale } from './locales.mjs'
import { profileModel } from './profiles.mjs'
import { createHistory } from './history.mjs'
import { recordQuery } from './records.mjs'
import { createSetup } from './setup.mjs'

let stop
export default function activate(orca) { stop = start(orca) }
export function deactivate() { stop?.() }

export function start(orca, { run = cli, remoteRun = run===cli ? cliAt : null, storageRoot=configRoot, dir = currentPath(storageRoot), navigate = openSession, infer,
  enrich = enrichSessions, stopTurn = interrupt, monitor = createBackgroundMonitor(), ask, setup=createSetup(),
  lookupWorkspaces=savedWorkspaces } = {}) {
  let sessions = new Map(), worktrees=[], lastSync = 0, pending, watcher, stopped = false, revision = 0
  let preferences, timer, settingsTimer, saving = false
  // This worker is the only writer of the panel's private keys. Cache even
  // missing values and share in-flight reads across the sidebar and editor.
  const values=new Map()
  const store={
    get(key) {
      if (!values.has(key)) {
        const read=Promise.resolve(orca.storage.get(key)).catch(error=>{
          if (values.get(key)===read) values.delete(key)
          throw error
        })
        values.set(key,read)
      }
      return values.get(key)
    },
    async set(key,value) {await orca.storage.set(key,value);values.set(key,value)},
    async delete(key) {await orca.storage.delete(key);values.delete(key)}
  }
  const stopping=new Set()
  const profiles=profileModel()
  const profileKey='project-profiles-v1'
  const profileState=async()=>await store.get(profileKey) || profiles.initial()
  const visibleTrees=()=>worktrees.filter(t=>!preferences?.excludeBots || !t.bot)
  // Store opaque keys only. Display names can collide and raw workspace IDs can contain paths.
  const treeStore='task-worktree-keys-v1'
  const legacyKeys=new Map()
  const savedProjects=tasks=>remember(tasks,'task-project-keys-v1','projectKey')
  async function remember(tasks,storageKey,field) {
    const last=new Map(await store.get(storageKey) || [])
    if (storageKey===treeStore) {
      // Older installations only saved the project. Query local metadata once
      // per missing session and never infer a location from its displayed name.
      const missing=tasks.map(t=>t.id).filter(id=>!sourceOf(id) && !sessions.has(id) && !last.has(id) && !legacyKeys.has(id))
      if (missing.length) {
        const saved=lookupWorkspaces(missing)
        for (const id of missing) legacyKeys.set(id,saved.has(id)?worktreeKey(saved.get(id)):null)
      }
    }
    const keys=new Map()
    for (const task of tasks) {
      if (field==='worktreeKey' && sourceOf(task.id)) continue
      const live=sessions.get(task.id)
      const key=live?.key ? live[field] : last.get(task.id) || (storageKey===treeStore && legacyKeys.get(task.id))
      if (key) keys.set(task.id,key)
    }
    if (keys.size!==last.size || [...keys].some(([id,key])=>last.get(id)!==key))
      await store.set(storageKey,[...keys])
    return keys
  }
  function knownWorkspace(id,key) {
    if (!key || sourceOf(id)) return
    const matches=localTrees.filter(t=>t.worktreeKey===key && !(preferences?.excludeBots && t.bot))
    if (matches.length===1) return matches[0]
  }
  const available=()=>preferences?.excludeBots ? new Map([...sessions].filter(([,s])=>!s.bot)) : sessions
  const notify = () => {
    if (!stopped) orca.panels.post('board.changed', { revision: ++revision })
  }
  const loadIcons=ids=>readProjectIcons(ids,run)
  let localSessions=new Map(),localTrees=[],switching
  const active=new Set()
  function combine() {
    sessions=new Map(localSessions)
    worktrees=[...localTrees]
    remotes.append(sessions,worktrees)
  }
  const remotes=remoteSources(store,remoteRun,async (items,key,current)=>{
    if (switching) throw new Error('오르카 연결 또는 로컬 저장소를 확인해 주세요.')
    if (!current()) return
    const work=(async()=>{
      if (!preferences) await preferencesNow()
      if (!current()) return
      await history.collect(items,current)
      if (current()) await observe(orca,dir,items,preferences,[],key)
    })()
    active.add(work)
    try {await work} finally {active.delete(work)}
  },async ()=>{
    combine()
    if (preferences && !switching && !stopped) await history.track(sessions,preferences)
    notify()
  },key=>history.pending(id=>sourceOf(id)===key)?null:[dir,preferences])
  const newHistory=()=>createHistory(dir,run,orca,notify,remoteRun,remotes.observed)
  let history=newHistory()
  const getIcons=projectIconCache(loadIcons,notify)
  const watchFolder = () => mkdir(dir, { recursive: true, mode: 0o700 }).then(() => {
    if (stopped) return
    const current = watch(dir, { persistent: false }, (_, name) => {
      if (name?.endsWith('.history') && history.pending(id=>!sourceOf(id))) {lastSync=0;notify()}
      if (!name || name === 'links.state' || name.endsWith('.json') || name.endsWith('.archive')) notify()
    })
    watcher=current
    current.on('error', () => {current.close();if (watcher===current) watcher=undefined})
  }).catch(() => {})
  let watching=watchFolder()
  const location=()=>({path:dir,defaultPath:defaultPath(storageRoot),canBrowse:process.platform==='win32'})
  async function switchFolder(path) {
    await Promise.allSettled([...active])
    await watching
    if (pending) await pending.catch(()=>{})
    await history.idle()
    if (stopped) throw new Error('오르카 연결 또는 로컬 저장소를 확인해 주세요.')
    const next=await changeStorage(storageRoot,dir,path)
    if (next!==dir) {
      watcher?.close()
      history.stop()
      dir=next
      history=newHistory()
      watching=watchFolder()
      await watching
      notify()
    }
    return location()
  }
  async function preferencesNow() {
    await watching
    preferences = await getPreferences(orca,dir)
    return preferences
  }
  orca.settings?.onDidChange?.(({key}) => {
    if (stopped || saving || !Object.hasOwn(defaults,key)) return
    clearTimeout(settingsTimer)
    settingsTimer = setTimeout(() => Promise.resolve(switching).catch(()=>{}).then(preferencesNow).then(()=>sync(true)).then(notify).catch(()=>{ preferences=undefined; notify() }),100)
  })

  function due() {
    const hasInternal=history.pending(id=>!sourceOf(id)) || [...localSessions.values()].some(s=>s.internalRunning || s.internalNeeds || s.combinedWorking || s.backgroundRunning || s.backgroundUnknown)
    return !lastSync || Date.now()-lastSync>=(hasInternal?3500:45000)
  }
  let refreshError=false, retryAfter=0
  async function sync(force = false) {
    if (pending) return pending
    if (!force && !due()) return
    pending = (async () => {
      await watching
      if (!preferences) await preferencesNow()
      const snapshot=await run('worktree', 'ps', '--limit', '10000')
      const trees=[]
      const fresh = inventory(snapshot,trees)
      for (const [id, item] of fresh) {
        const live = sessions.get(id)
        if (live?.key && live.key === item.key && live.since > item.since) {
          fresh.set(id, { ...item, status:live.status, since:live.since })
        }
      }
      if (stopped) return
      await observe(orca,dir,fresh,preferences,snapshot.worktrees)
      if (stopped) return
      const visible=preferences?.excludeBots?new Map([...fresh].filter(([,s])=>!s.bot)):fresh
      const tracked=new Set((await readTasks(dir)).tasks.map(t=>t.id).filter(id=>visible.has(id)))
      const needTerminals=orca.grantedCapabilities?.includes('terminal:send') &&
        [...visible.values()].some(s=>tracked.has(s.id) && s.kind==='terminal' && s.status==='working')
      const terminals=needTerminals?Promise.resolve().then(()=>run('terminal','list','--limit','10000')).catch(()=>null):null
      enrich(fresh,{tracked})
      const [result]=await Promise.all([terminals,!stopped && monitor(visible,tracked)])
      if (stopped) return
      if (result?.terminals) bindTerminals(fresh,result.terminals)
      // A status event can arrive during the CLI or background process lookup.
      for (const [id,item] of fresh) {
        const live=sessions.get(id)
        if (live?.key && live.key===item.key && live.since>item.since) fresh.set(id,live)
      }
      localSessions=fresh
      localTrees=trees
      combine()
      if (!stopped) await history.track(sessions,preferences)
      lastSync = Date.now()
      refreshError=false
      retryAfter=0
    })()
    try {await pending} catch(e) {refreshError=true;retryAfter=Date.now()+5000;throw e}
    finally {pending=undefined}
  }

  // A new workspace can appear before its initial chat, or remain empty.
  // Coalesce the workspace, terminal and agent events for one launch.
  function scheduleSync() {
    if (stopped) return
    if (!timer) timer=setTimeout(async() => {
      timer=undefined
      try {
        if (switching) await switching
        if (pending) await pending
        if (!stopped) await sync(true)
      } catch { lastSync=0 }
      notify()
    },700)
  }
  for (const event of ['workspace.created','workspace.removed','workspace.changed']) orca.events.on(event,scheduleSync)
  orca.events.on('agent.status.changed', event => {
    if (stopped) return
    const known = applyEvent(localSessions, event)
    if (known && preferences && !switching) {
      const item=[...localSessions.values()].find(s=>s.key===event.paneKey &&
        (!event.workspaceId || event.workspaceId===s.worktreeId || event.workspaceListId===s.worktreeId))
      if (item) history.track(sessions,preferences,item.id).catch(()=>{lastSync=0})
    }
    // On a main-turn end, wait for the child-aware snapshot before moving the card.
    if (known && event.mainAgent?.state!=='done') notify()
    scheduleSync()
  })
  const doneKey = id => 'closed-' + id
  const holdKey = id => 'held-' + id
  const pinKey = id => 'pinned-' + id
  async function view({ force = false, choose = false, catalog = false, knownLanguage, background=false } = {}) {
    let warning = ''
    if (force) remotes.kick()
    if (background && lastSync && !force) {
      if (!pending && (due() || choose && Date.now()-lastSync>=5000) && Date.now()>=retryAfter)
        sync(true).then(notify,notify)
    } else {
      try {await sync(force || choose)} catch {refreshError=true}
    }
    if (refreshError) warning='오르카에 연결하지 못해 마지막 상태를 표시합니다. 새로고침해 주세요.'
    const [{tasks:all,skipped},index,links]=await Promise.all([readTasks(dir),readIndex(dir),readLinks(dir)])
    const tasks=all.filter(t=>remotes.visible(t.id) && (!preferences?.excludeBots ||
      !index.bots.has(t.id) && !sessions.get(t.id)?.bot)).map(remotes.decorate)
    if (history.changed(tasks) && lastSync) await history.track(sessions,preferences)
    const display=history.display(sessions)
    if (skipped) warning += ' 읽을 수 없는 업무 ' + skipped + '건을 제외했어요.'
    const included=new Set(tasks.map(t=>t.id))
    for (const [id,link] of links) if (!included.has(id)||!included.has(link.parent)) links.delete(id)
    const pins=new Set(), completions=new Map(), holds=new Map()
    await Promise.all(tasks.map(async ({id})=>{
      const [closed,pinned,held]=await Promise.all([store.get(doneKey(id)),store.get(pinKey(id)),store.get(holdKey(id))])
      completions.set(id,closed)
      if (held) holds.set(id,held)
      if (pinned===true) pins.add(id)
    }))
    const legacy=tasks.filter(t=>completions.get(t.id)?.version===t.version && !index.done.has(t.id))
    if (legacy.length) await locked(dir,async()=>{
      const state=await readIndex(dir)
      for (const t of legacy) {
        const old=await store.get(doneKey(t.id))
        if (old?.version===t.version && !state.done.has(t.id)) state.done.set(t.id,old)
      }
      await saveIndex(dir,state)
    })
    let cards = groupCards(tasks,display,links,completions,preferences?.resumeDone,pins,holds)
    // An internal agent or detached process may start and finish without a
    // new main-turn timestamp. Retire an observed hold, even after a restart.
    const resumed=cards.filter(c=>holds.get(c.id)?.version===c.version && c.lane!=='held' &&
      [c,...(c.children||[])].some(s=>s.since>holds.get(c.id).at || (s.busy && !s.backgroundUnknown)))
    if (resumed.length) await locked(dir,async()=>{
      for (const {id,version} of resumed) {
        const current=await store.get(holdKey(id))
        if (current?.version===version && current.at===holds.get(id).at) await store.delete(holdKey(id))
      }
    })
    const state=await profileState()
    const [projectKeys,treeKeys]=await Promise.all([savedProjects(all),remember(all,treeStore,'worktreeKey')])
    const scope=profiles.allowed(state)
    let scoped=tasks, scopedLinks=links
    const hiddenChildren=new Map()
    if (scope) {
      scoped=tasks.filter(t=>scope.has(projectKeys.get(t.id)))
      const selected=new Set(scoped.map(t=>t.id))
      scopedLinks=new Map([...links].filter(([id,l])=>selected.has(id) && selected.has(l.parent)))
      cards=groupCards(scoped,display,scopedLinks,completions,preferences?.resumeDone,pins,holds)
      for (const [id,{parent}] of links) if (selected.has(parent) && !selected.has(id))
        hiddenChildren.set(parent,(hiddenChildren.get(parent)||0)+1)
      for(const c of cards) {
        if (links.has(c.id)) c.outsideParent=true
        if (hiddenChildren.has(c.id)) c.outsideChildren=hiddenChildren.get(c.id)
      }
    }
    for (const row of cards) for (const c of [row,...(row.children||[])]) {
      if (!c.canOpen && !sessions.has(c.id) && knownWorkspace(c.id,treeKeys.get(c.id))) c.canOpenWorkspace=true
      if(index.bots.has(c.id)) c.bot=true
      if(c.lane==='complete') c.report=history.report(c.id)
    }
    const live=available()
    const choices = choose || catalog ? choicesFor(scoped,scope?new Map([...live].filter(([,s])=>scope.has(s.projectKey))):live,scopedLinks) : []
    if (scope) for(const s of choices) {
      if (links.has(s.id) && !scopedLinks.has(s.id)) s.outsideParent=true
      if (hiddenChildren.has(s.id)) s.coordinator=true
    }
    const trees = choose || catalog ? visibleTrees().filter(t=>!scope || scope.has(t.projectKey)) : []
    const projectIcons=orca.grantedCapabilities?.includes('workspace:read') ?
      getIcons(cards.flatMap(c=>[c.repoId,...(c.children||[]).map(s=>s.repoId)]),force) : {}
    const locale=knownLanguage===preferences?.language ? null : boardLocale(preferences?.language)
    return { cards, choices, worktrees:trees, profiles:profiles.summary(state), projectIcons, settings:preferences, locale, warning:warning.trim(), lastSync, revision }
  }

  const stale=()=>new Error('업무가 바뀌었어요. 새로고침해 주세요.')
  async function records(includeArchived=true) {
    await watching
    if (!preferences) await preferencesNow()
    const [state,index,active,archives]=await Promise.all([
      profileState(),readIndex(dir),readTasks(dir),includeArchived?readArchives(dir):[]
    ])
    const scope=profiles.allowed(state), keys=await savedProjects(active.tasks)
    const liveIds=new Set(active.tasks.map(t=>t.id))
    const items=[]
    for (const t of [...active.tasks,...archives]) {
      const live=sessions.get(t.id), archived=!!t.archived
      const projectKey=archived?t.projectKey:keys.get(t.id)||''
      if ((archived && liveIds.has(t.id)) || !remotes.visible(t.id) ||
          (preferences.excludeBots && (index.bots.has(t.id) || live?.bot)) ||
          (scope && !scope.has(projectKey))) continue
      const source=remotes.decorate(t)
      items.push({id:t.id,version:t.version,title:t.title,projectKey,project:t.project||live?.project||'',
        workspace:t.workspace||live?.workspace||'',remote:source.remote||'',archived,archivedAt:t.archivedAt||0,
        registered:t.registered,canOpen:!archived && !!live?.key})
    }
    return {items:items.sort((a,b)=>(b.archivedAt||b.registered)-(a.archivedAt||a.registered)),
      profile:state.active,revision:state.revision}
  }
  function requireRow(catalog,{id,version},archived) {
    const row=catalog.items.find(t=>t.id===id && t.version===version && t.archived===archived)
    if (!row) throw stale()
    return row
  }
  const handlers = {
    'board.setup':setup,
    'board.locale':({language})=>boardLocale(language),
    'board.remotes':remotes.configure,
    'board.storage':async input=>{
      if (input.action==='browse') return {path:await browseFolder(dir)}
      if (input.action!=='change') return location()
      switching=switchFolder(input.path)
      try {return await switching} finally {switching=null}
    },
    'board.view': view,
    'board.records':()=>records(),
    'board.insights':async (input,{signal})=>{
      await history.idle()
      const catalog=await records()
      const matches=state=>input.profile===state.profile && input.revision===state.revision
      if (!matches(catalog)) throw stale()
      const check=async()=>{
        const current=await records()
        if (stopped || !matches(current)) throw stale()
        const rows=new Map(current.items.map(r=>[r.id,r]))
        for (const row of catalog.items) {
          const item=rows.get(row.id)
          if (item?.version!==row.version || item.archived!==row.archived || item.projectKey!==row.projectKey)
            throw stale()
        }
      }
      return recordQuery(dir,catalog.items,input,{signal,language:preferences.language,ask,check})
    },
    'board.archive':async input=>{
      await history.idle()
      await locked(dir,async()=>{
        const {id}=requireRow(await records(),input,true)
        const restored=await changeArchive(dir,input)
        history.remove(id)
        if (restored) {
          if (restored.projectKey) {
            const keys=new Map(await store.get('task-project-keys-v1') || [])
            keys.set(id,restored.projectKey)
            await store.set('task-project-keys-v1',[...keys])
          }
          if (restored.done) await store.set(doneKey(id),restored.done)
          if (restored.held) await store.set(holdKey(id),restored.held)
          if (restored.pinned) await store.set(pinKey(id),true)
        }
      })
      notify()
      return {ok:true}
    },
    'board.history': async ({id,version,archived})=>{
      if (archived) return history.history(requireRow(await records(),{id,version},true))
      const [index,state,all]=await Promise.all([readIndex(dir),profileState(),readTasks(dir)])
      const scope=profiles.allowed(state)
      const task=all.tasks.find(t=>t.id===id && t.version===version)
      if (!task || !remotes.visible(id)) throw new Error('업무가 바뀌었어요. 새로고침해 주세요.')
      if (preferences?.excludeBots && (index.bots.has(id) || sessions.get(id)?.bot) ||
          scope && !scope.has((await savedProjects(all.tasks)).get(id)))
        throw new Error('업무가 바뀌었어요. 새로고침해 주세요.')
      if (history.changed([task]) && lastSync) await history.track(sessions,preferences)
      return history.history(task)
    },
    'board.profiles': async input=>{
      if (!input.action) {
        await sync(true)
        const state=await profileState()
        const catalog=profiles.catalog(visibleTrees(),state)
        // The dialog has its own project list, including projects with no cards.
        // The board cache returns immediately and only updates mounted cards.
        const icons=orca.grantedCapabilities?.includes('workspace:read') ?
          await loadIcons(catalog.map(p=>p.repoId).filter(Boolean)).catch(()=>({})) : {}
        return {...state,catalog,icons}
      }
      const next=await locked(dir,async()=>{
        const state=await profileState()
        const updated=profiles.change(state,input,profiles.catalog(visibleTrees(),state),randomUUID())
        await store.set(profileKey,updated)
        return profiles.summary(updated)
      })
      notify()
      return next
    },
    'board.settings': async ({ value }) => {
      if (!value) return preferencesNow()
      const before = await preferencesNow()
      const next = policy({ ...before, ...value })
      saving = true
      try {
        for (const [key,v] of Object.entries(next)) if (before[key]!==v) await orca.settings.set(key,v)
      } finally {
        saving = false
        await preferencesNow()
        notify()
      }
      return preferences
    },
    'board.batch': async (input,{signal}) => {
      await sync(true)
      const live=available()
      const read=(command,verb,id,...args)=>{
        if (!sourceOf(id)) return run(command,verb,id,...args)
        const route=live.get(id)?.route
        if (!route || !remotes.visible(id) || command!=='agent' || verb!=='read') throw new Error()
        return remoteRun(route.id,command,verb,route.sessionId,...args)
      }
      const result = await batch(input,live,dir,read,signal,infer)
      notify()
      return result
    },
    'board.group': async ({parent,add,remove,expected,move,summarizeNew}) => {
      await sync(true)
      const {linked,detached,created} = await linkSessions(dir,available(),parent,add,remove,expected,move,summarizeNew===true)
      notify()
      return {linked,detached,toSummarize:created.filter(t=>t.origin==='fallback').map(t=>t.id)}
    },
    'board.remove': async ({items,note=''}) => {
      await history.idle()
      const meta=new Map()
      const ids=await removeTasks(dir,items,meta,note,async()=>{
        const catalog=await records(false)
        for (const item of items) {
          const row=requireRow(catalog,item,false)
          meta.set(row.id,{projectKey:row.projectKey,pinned:await store.get(pinKey(row.id)),held:await store.get(holdKey(row.id))})
        }
      })
      for (const id of ids) {
        history.remove(id)
        await store.delete(doneKey(id))
        await store.delete(holdKey(id))
        await store.delete(pinKey(id))
      }
      notify()
      return {removed:ids.length}
    },
    'board.register': async ({ id, title }) => {
      await sync(true)
      const item = available().get(id)
      if (!item?.key) throw new Error('목록을 새로고침하고 세션을 선택해 주세요.')
      await locked(dir,async()=>{
        if ((await readTasks(dir)).tasks.some(t => t.id === id)) throw new Error('이미 등록된 세션입니다.')
        await register(item, title, dir)
      })
      notify()
      return { ok: true }
    },
    'board.action': async ({ id, version, action, title, stopToken }, { signal }) => {
      if (!validId(id)) throw new Error('세션 ID 오류')
      const filing=action==='complete' || action==='hold' || action==='retry-report'
      const source=sourceOf(id)
      if (source && (!remotes.visible(id) || action==='stop')) throw new Error('지원하지 않는 작업입니다.')
      if (source && (filing || action==='open')) await remotes.refresh(source)
      if (filing && pending) await pending
      if (filing) await sync(true)
      const current = async () => {
        const task = (await readTasks(dir)).tasks.find(t => t.id === id)
        if (!task || task.version !== version) throw new Error('업무가 바뀌었어요. 새로고침해 주세요.')
        return task
      }
      if (action === 'open') {
        // A stale inventory must not block the host's independent workspace lookup.
        if (!source && !refreshError && !pending && Date.now()-lastSync>5000)
          sync(true).then(notify,notify)
        await current()
        if (source) {
          const item=sessions.get(id)
          return openRemote(orca,item,signal,()=>!stopped && remotes.visible(id) &&
            sessions.get(id)?.key===item?.key && sessions.get(id)?.worktreeId===item?.worktreeId)
        }
        const item=sessions.get(id)
        if (item?.key && !refreshError && !pending) return navigate(orca,item,signal,run)
        const key=item ? (item.key && item.worktreeKey) : new Map(await store.get(treeStore) || []).get(id)
        const tree=knownWorkspace(id,key)
        if (!tree) throw new Error('이 세션을 하나로 특정할 수 없습니다.')
        return navigate(orca,{id,workspaceOnly:key,hostWorkspaceKey:tree.hostWorkspaceKey,kind:item?.kind},signal,run)
      }
      if (action==='stop') {
        if (stopping.has(id)) throw new Error('이미 중단을 요청하고 있어요.')
        stopping.add(id)
        try {
          if (pending) await pending
          await sync(true)
          await current()
          return await stopTurn(orca,available().get(id),stopToken,run,signal)
        } finally { stopping.delete(id); lastSync=0; notify() }
      }
      await history.idle()
      let reportJob
      await locked(dir,async()=>{
        const task = await current()
        if (action==='pin') await store.set(pinKey(id),true)
        else if (action==='unpin') await store.delete(pinKey(id))
        else if (action === 'edit') {
          const completion = await store.get(doneKey(id))
          const held = await store.get(holdKey(id))
          const updated = await register(task, title, dir)
          await history.action(task,'edit',preferences,sessions.get(id),null,updated)
          if (held?.version===version) await store.set(holdKey(id),{...held,version:updated.version})
          if (completion?.version === version || (completion && preferences?.resumeDone === false)) {
            const changed={ ...completion, version: updated.version }
            await store.set(doneKey(id),changed)
            await recordCompletion(dir,id,changed)
          }
        } else if (filing) {
          const links = await readLinks(dir)
          const label=action==='hold'?'보류':'완료'
          if (links.has(id)) throw new Error('총괄 카드에서 '+label+'해 주세요.')
          const ids = [id,...[...links.values()].filter(l=>l.parent===id && !(preferences?.excludeBots && sessions.get(l.id)?.bot)).map(l=>l.id)]
          if (ids.some(key=>activityFor(sessions.get(key)).busy))
            throw new Error('진행 중인 세션은 응답이 끝난 뒤 '+label+'할 수 있어요.')
          if (action==='hold') {
            await store.set(holdKey(id),{version,at:Date.now()})
            await store.delete(doneKey(id))
            await recordCompletion(dir,id,null)
            await history.action(task,action,preferences,sessions.get(id))
          } else if (action==='retry-report') {
            const done=await store.get(doneKey(id))
            reportJob=await history.action(task,action,preferences,available().get(id),done)
          } else {
            if (history.report(id)==='pending') throw new Error('완료 보고를 기다리고 있어요.')
            const done={version,at:Date.now(),label:sessions.get(id)?.label||''}
            reportJob=await history.action(task,action,preferences,available().get(id),done)
            await store.set(doneKey(id),done)
            await recordCompletion(dir,id,done)
            await store.delete(holdKey(id))
          }
        } else if (action === 'unhold') {
          await store.delete(holdKey(id))
          await history.action(task,action,preferences,sessions.get(id))
        } else if (action === 'reopen') {
          await store.delete(doneKey(id))
          await recordCompletion(dir,id,null)
          await history.action(task,action,preferences,sessions.get(id))
        }
        else throw new Error('지원하지 않는 작업입니다.')
      })
      notify()
      if (reportJob) await history.deliver(reportJob,sessions.get(id))
      if (action==='hold') return {ok:true,message:'보류로 옮겼어요.'}
      if (action==='unhold') return {ok:true,message:'보류를 해제했어요.'}
      return { ok: true }
    }
  }
  for (const [name, fn] of Object.entries(handlers)) {
    orca.panels.handle(name, async (input, context) => {
      let request
      try {
        while (switching) await switching.catch(()=>{})
        request=fn(input || {},context || {})
        if (name!=='board.storage') active.add(request)
        return await request
      }
      catch (e) {
        // Child process stdout can include prompts. Never return it to a frame or a log.
        if (e.code || e instanceof SyntaxError) throw new Error('오르카 연결 또는 로컬 저장소를 확인해 주세요.')
        throw e
      } finally {active.delete(request)}
    })
  }
  // Take the baseline even if no panel has opened yet.
  sync().catch(()=>{})
  return () => { stopped = true; remotes.stop(); history.stop(); clearTimeout(timer); clearTimeout(settingsTimer); watcher?.close(); monitor.close?.() }
}
