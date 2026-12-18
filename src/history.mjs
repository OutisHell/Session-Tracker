import { randomUUID } from 'node:crypto'
import { readTasks } from '../skill/task-tracker/scripts/tasks.mjs'
import { finishRestore, locked, readIndex, readLinks } from '../skill/task-tracker/scripts/registry.mjs'
import { lastRound, readJournal, reportFor, saveJournal } from '../skill/task-tracker/scripts/journal.mjs'
import { languages, languageCode } from '../skill/task-tracker/scripts/languages.mjs'
import { activityFor } from './model.mjs'
import { terminalFor } from './session-info.mjs'

const duration=180000
const stamp=(h,type,at=Date.now(),extra={})=>{
  const entry={type,at:Math.max(h.entries.at(-1)?.at||0,at),...extra}
  h.entries.push(entry)
  return entry
}
function attach(h,task,done) {
  if (h.version===task.version || finishRestore(h,task)) return
  const first=!h.version
  if (h.guard) finish(h)
  h.version=h.assignment=task.version
  h.changed=false
  h.closed=done?.version===task.version?done.at:0
  h.through=0
  h.status=''
  h.since=0
  h.held=false
  stamp(h,first?'registered':'assigned',task.registered,{title:task.title})
  if (h.closed) stamp(h,'complete',h.closed)
}

function finish(h,through=0) {
  const entry=lastRound(h)
  if (entry?.report==='pending') entry.report='failed'
  h.through=Math.max(h.through||0,through)
  h.since=Math.max(h.since||0,through)
  delete h.guard
}

// A report runs inside the original session. Fence only that turn; its final
// timestamp is ignored for auto-reopen, but not a newer user turn.
function consumeReport(h,s,now) {
  const job=h.guard
  if (!job) return false
  const since=s?.since||0
  if (job.remote && !job.received && now<job.until) return true
  if (job.remote && job.received && s?.key && !activityFor(s).busy) {
    finish(h,since)
    h.status=s.status
    return true
  }
  if (s?.status==='working' && since>=job.before) {
    if (job.received && since>job.received && since>job.started) {
      finish(h,job.started)
      return false
    }
    // A tool invocation can change stateStartedAt without starting a new user turn.
    job.started=since || job.before
  } else if (s?.key && since>job.before && (['done','failed'].includes(s.status) ||
      (job.received && s.status==='waiting'))) {
    finish(h,since)
    h.status=s.status
    return true
  }
  if (now>=job.until) {
    finish(h,job.started || 0)
    return false
  }
  return true
}
function observeStatus(h,s,children,settings,now) {
  if (consumeReport(h,s,now)) return
  const own=activityFor(s)
  const childBusy=children.some(c=>activityFor(c).busy)
  const status=childBusy && !['blocked','waiting','failed'].includes(own.status)?'working':own.status
  const since=Math.max(s?.since||0,...children.map(c=>c?.since||0))
  const active=own.busy || childBusy
  const advanced=since>Math.max(h.since,h.through,h.closed||0)
  const changed=active && h.status!=='working' || advanced
  if (changed && h.status) {
    h.changed=true
    if ((h.closed && settings.resumeDone) || h.held) {
      stamp(h,'resumed',advanced?Math.min(now,since):now)
      h.closed=0
      h.held=false
    }
  }
  if (h.status!==status) {
    stamp(h,status,advanced?Math.min(now,since):now)
    h.status=status
  }
  h.since=Math.max(h.since,since)
}
function begin(h,entry,settings,s) {
  entry.report='pending'
  h.guard={key:randomUUID(),language:settings.language,before:s?.since||0,until:Date.now()+duration}
  if (s?.route) {
    h.guard.remote=true
    const prior=h.entries.findLast(e=>e.assignment===h.assignment && e.round<entry.round && e.summary)
    return {key:h.guard.key,id:s.id,remote:true,language:languages[languageCode(settings.language)],
      after:prior ? new Date(prior.at).toISOString() : ''}
  }
  return {key:h.guard.key,id:s?.id}
}
export function createHistory(dir,run,orca,notify,remoteRun,observed=()=>true) {
  const cache=new Map()
  let queue=Promise.resolve(), stopped=false
  function remember(id,h) {
    cache.set(id,{version:h.version,guard:!!h.guard,closed:h.closed,through:h.through,
      report:h.closed?lastRound(h)?.report:undefined})
  }
  function track(sessions,settings,only) {
    const now=Date.now()
    // Preserve short status changes across coalesced worktree refreshes.
    const snapshot=new Map([...sessions].map(([id,s])=>[id,{...s}]))
    const work=queue.then(async()=>{
      if (stopped) return
      await locked(dir,async()=>{
        if (stopped) return
        const [index,links]=await Promise.all([readIndex(dir),readLinks(dir)])
        const {tasks}=await readTasks(dir,only?[only,links.get(only)?.parent]:undefined)
        const children=new Map()
        for (const [id,{parent}] of links) {
          if (!observed(id) && !snapshot.has(id)) continue
          if (settings.excludeBots && (index.bots.has(id)||snapshot.get(id)?.bot)) continue
          if (!children.has(parent)) children.set(parent,[])
          children.get(parent).push(snapshot.get(id))
        }
        await Promise.all(tasks.map(async task=>{
          const id=task.id
          if (!observed(id)) return
          if (only && id!==only && id!==links.get(only)?.parent) return
          if (settings.excludeBots && (index.bots.has(id)||snapshot.get(id)?.bot)) return
          const h=await readJournal(dir,id)
          const before=JSON.stringify(h)
          attach(h,task,index.done.get(id))
          observeStatus(h,snapshot.get(id),children.get(id)||[],settings,now)
          if (JSON.stringify(h)!==before) await saveJournal(dir,id,h)
          remember(id,h)
        }))
      })
    })
    queue=work.catch(()=>{})
    return work
  }
  function display(sessions) {
    const visible=new Map(sessions)
    for (const [id,h] of cache) {
      const s=sessions.get(id)
      if (!s || !h.closed) continue
      if (h.guard || (h.through && s.since<=h.through && !activityFor(s).busy)) {
        visible.set(id,{...s,status:'done',since:h.closed,internalRunning:0,internalNeeds:0,
          combinedWorking:false,combinedNeeds:'',backgroundRunning:0,backgroundUnknown:false,stopToken:''})
      }
    }
    return visible
  }
  // Called under the task lock. A title edit is not a new assignment.
  async function action(task,name,settings,s,done,updated) {
    const h=await readJournal(dir,task.id)
    attach(h,task,undefined)
    let request
    const previous=lastRound(h)
    if (name==='retry-report') {
      if (!settings.completionReport || !done || h.closed!==done.at || done.version!==task.version ||
          h.guard || previous?.report!=='failed' || !s?.key || activityFor(s).busy)
        throw new Error('지금은 완료 보고를 다시 요청할 수 없어요.')
      request=begin(h,previous,settings,s)
    } else if (name==='complete') {
      const same=previous && !h.changed && (previous.report || !settings.completionReport)
      if (h.guard) throw new Error('완료 보고를 기다리고 있어요.')
      h.closed=done.at
      h.held=false
      h.changed=false
      const entry=stamp(h,'complete',done.at,{assignment:h.assignment})
      if (!same) {
        entry.round=(previous?.round||0)+1
        if (settings.completionReport) {
          if (s?.key) request=begin(h,entry,settings,s)
          else entry.report='failed'
        }
      } else entry.reused=previous.round
    } else if (name==='edit') {
      h.version=updated.version
      stamp(h,'edit',Date.now(),{title:updated.title})
    } else if (['hold','unhold','reopen'].includes(name)) {
      if (h.guard) finish(h)
      h.closed=0
      h.held=name==='hold'
      stamp(h,name)
    }
    await saveJournal(dir,task.id,h)
    remember(task.id,h)
    return request
  }
  async function deliver(job,s) {
    if (!job || stopped) return
    // No project, task, previous summary or other user content in this prompt.
    const prompt=job.remote ?
      'BOARD_REPORT_'+job.key+' Completion report only. Do not run tools, register a task or resume work. '+
      'Summarize changed results, key decisions or fixes and remaining work'+(job.after?' since '+job.after:'')+
      ' in 1–3 sentences in '+job.language+'. Exclude secrets and quotations. Reply with exactly this prefix, a space and the summary: BOARD_REPORT_'+job.key :
      '$task-tracker 완료 보고 '+job.key+
      '. 현재 업무의 완료 기록만 남겨 주세요. 작업 재개나 신규 등록은 하지 마세요. '+
      '기존 대화만 참고하세요. node "$HOME/.codex/skills/task-tracker/scripts/report.mjs" context '+job.key+
      ' 로 업무와 직전 보고를 확인하고, 지정 언어로 이번에 달라진 결과, 주요 결정이나 해결 방법, 남은 일만 1~3문장으로 작성해 '+
      '같은 스크립트의 submit '+job.key+' "요약" 으로 저장하세요. 비밀과 대화 원문은 제외하세요. 저장 후 짧게 확인만 해 주세요.'
    try {
      if (!s?.key || job.id!==s.id || activityFor(s).busy || s.bot || !!job.remote!==!!s.route) throw new Error()
      const send=job.remote ? (...args)=>remoteRun(s.route.id,...args) : run
      if (s.kind==='chat') {
        await send('agent','send',s.route?.sessionId||s.id,prompt)
      } else {
        if (!orca.grantedCapabilities?.includes('terminal:send')) throw new Error()
        const t=terminalFor(s,(await send('terminal','list','--limit','10000')).terminals)
        if (!t || stopped || !/^term_[\w-]+$/.test(t.handle)) throw new Error()
        await send('orchestration','send','--to',t.handle,'--type','handoff','--subject','Session Tracker','--body',prompt)
      }
    } catch {
      if (stopped) return
      await locked(dir,async()=>{
        const h=await readJournal(dir,job.id)
        if (h.guard?.key!==job.key) return
        finish(h)
        await saveJournal(dir,job.id,h)
        remember(job.id,h)
      })
      notify()
    }
  }
  async function history(task) {
    await queue
    const h=await readJournal(dir,task.id)
    if (h.version!==task.version) throw new Error('업무가 바뀌었어요. 새로고침해 주세요.')
    return {entries:h.entries.map(({assignment,...entry})=>entry),report:h.closed?lastRound(h)?.report||'':''}
  }
  // Only the selected session may answer its own single-use completion request.
  // Never persist the agent read result, or scan conversations during discovery.
  async function collect(sessions,current) {
    for (const s of sessions.values()) {
      if (stopped || !current()) return
      if (!s.route || !s.key || s.bot || activityFor(s).busy || cache.get(s.id)?.guard===false) continue
      const {guard}=await readJournal(dir,s.id)
      if (!guard?.remote || guard.received || guard.until<=Date.now()) continue
      try {
        const marker='BOARD_REPORT_'+guard.key+' '
        const {entries}=await remoteRun(s.route.id,'agent','read',s.route.sessionId,'--limit','20')
        const replies=entries.filter(e=>e.role==='assistant' && typeof e.text==='string' && e.text.trimStart().startsWith(marker))
        if (replies.length===1 && current() && !stopped)
          await reportFor(dir,s.id,guard.key,replies[0].text.trimStart().slice(marker.length))
      } catch { /* Retry on the next remote snapshot until the guard expires. */ }
    }
  }
  return {track,display,action,deliver,history,collect,
    changed:tasks=>tasks.some(t=>observed(t.id) && cache.get(t.id)?.version!==t.version),
    pending:(matches=()=>true)=>[...cache].some(([id,h])=>h.guard && matches(id)),
    report:id=>cache.get(id)?.report||'',
    idle:()=>queue, remove:id=>cache.delete(id), stop:()=>{stopped=true}}
}
