import { readJournal } from '../skill/task-tracker/scripts/journal.mjs'
import { clean, runRecords } from './summarize.mjs'

const invalid=()=>new Error('업무가 바뀌었어요. 새로고침해 주세요.')
const types=new Set(['registered','assigned','edit','working','waiting','blocked','done','failed','unknown',
  'missing','ambiguous','complete','reopen','resumed','hold','unhold','archive','restore'])
const limit=60
function periodBounds(key,now) {
  const start=new Date(now)
  start.setHours(0,0,0,0)
  const day=start.getDate(), weekday=(start.getDay()+6)%7
  if (key==='all') return [0,now+1]
  if (key==='week') start.setDate(day-weekday)
  else if (key==='lastWeek') {
    start.setDate(day-weekday)
    const end=start.getTime()
    start.setDate(start.getDate()-7)
    return [start.getTime(),end]
  } else if (key==='month') start.setDate(1)
  else if (key==='30d') start.setDate(day-29)
  else if (key!=='today') throw invalid()
  return [start.getTime(),now+1]
}
function time(at) {
  const d=new Date(at)
  return new Date(at-d.getTimezoneOffset()*60000).toISOString().slice(0,19)
}
function words(text) {
  const raw=text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}_-]{2,}/gu)||[]
  return [...new Set(raw.flatMap(word=>{
    const stem=word.replace(/(?:에서|으로|까지|은|는|이|가|을|를|에|과|와|의|도|만)$/u,'')
    return stem!==word && stem.length>=2 ? [word,stem] : [word]
  }))].slice(0,24)
}
const compare=(a,b)=>b.relevance-a.relevance || b.score-a.score || b.at-a.at
const tokens=(text,terms)=>terms.reduce((n,w)=>n+(text.includes(w)?1:0),0)

// Read on demand in bounded batches. Keep only small, whitelisted evidence
// records, never a journal guard, CLI transcript, raw session ID or file path.
export async function recordQuery(dir,rows,input,{signal,now=Date.now(),language='ko',ask=runRecords,check=async()=>{}}={}) {
  const {period='all',kind,projectKey,id,version}=input
  if (!['stats','summary','report','pending','question','note'].includes(kind)) throw invalid()
  const [start,end]=periodBounds(period,now)
  const question=kind==='question'?clean(input.question,600):''
  if (kind==='question' && !question) throw invalid()
  const previous=question && input.previous ? {question:clean(input.previous.question),answer:clean(input.previous.answer,800)} : null
  const terms=words(question), prior=words(previous?.question||'')
  const selected=rows.filter(r=>(!projectKey || r.projectKey===projectKey) && (!id || r.id===id && r.version===version))
  if ((id && selected.length!==1) || kind==='note' && (!id || selected[0].archived)) throw invalid()
  const stats={tasks:0,completed:0,archived:0,events:0}
  const candidates=[]
  for(let i=0;i<selected.length;i+=20) {
    signal?.throwIfAborted?.()
    await Promise.all(selected.slice(i,i+20).map(async (row,k)=>{
      const h=await readJournal(dir,row.id)
      if (h.version && h.version!==row.version) throw invalid()
      const entries=h.entries.length?h.entries:[{type:'registered',at:row.registered,title:row.title}]
      let title='',hasEvents=false,assignment=0,relevance=0
      const choices=[]
      function finishAssignment() {
        if (!choices.length) return
        // Keep the latest state with the matching report. A later assignment
        // in the same session may be unrelated to the user's question.
        choices.at(-1).score+=kind==='pending'?10:2
        for (const c of choices) c.relevance=relevance
        candidates.push(...choices)
        candidates.sort(compare)
        candidates.length=Math.min(candidates.length,limit)
        choices.length=0
        relevance=0
      }
      const first=kind==='note'?Math.max(0,entries.findLastIndex(e=>e.type==='assigned')):0
      for(let j=first;j<entries.length;j++) {
        const e=entries[j]
        if (e.type==='assigned') {finishAssignment();assignment++}
        if (e.title) title=e.title
        if (!types.has(e.type) || !Number.isSafeInteger(e.at) || e.at<start || e.at>=end) continue
        hasEvents=true
        stats.events++
        if (e.type==='complete') stats.completed++
        if (kind==='stats') continue
        const event={task:i+k,assignment,at:time(e.at),project:clean(row.project,120),workspace:clean(row.workspace,100),
          source:row.remote?'remote':'local',title:clean(title||row.title,140),type:e.type,
          ...(e.round?{round:e.round}:{}),...(e.summary?{summary:clean(e.summary,800)}:{})}
        const text=[event.project,event.workspace,event.title,event.summary].join(' ').normalize('NFKC').toLowerCase()
        const hits=tokens(text,terms),earlier=tokens(text,prior)
        relevance=Math.max(relevance,hits?2:earlier?1:0)
        const score=12*hits+3*earlier+(event.summary?6:e.type==='complete'?3:0)+
          (kind==='pending' && ['hold','blocked','waiting','failed'].includes(e.type)?4:0)
        if (choices.length>limit*2) {choices.sort(compare);choices.length=limit}
        choices.push({row,event,at:e.at,offset:j,score,relevance:0})
      }
      if (hasEvents) {stats.tasks++;if (row.archived) stats.archived++}
      finishAssignment()
    }))
  }
  const result={stats,sources:[],answer:'',limited:false}
  if (!stats.tasks || kind==='stats') return result
  const events=[],evidence=[]
  let bytes=0
  for (const c of candidates) {
    if (c.relevance<candidates[0].relevance) break
    const event={index:events.length,...c.event}
    const cost=Buffer.byteLength(JSON.stringify(event))
    if (bytes+cost>28000) break
    bytes+=cost
    events.push(event)
    evidence.push({...c.row,offset:c.offset,at:c.at})
  }
  result.limited=stats.events>events.length
  await check()
  signal?.throwIfAborted?.()
  let output
  try {
    output=await ask({kind,question,previous,period,from:start?time(start):null,until:time(end-1),
      stats,limited:result.limited,events},signal,language)
    if (!output || typeof output.answer!=='string' || !output.answer.trim() || !Array.isArray(output.sources))
      throw new Error()
  } catch {throw new Error('Codex 요약을 완료하지 못했어요.')}
  await check()
  signal?.throwIfAborted?.()
  result.answer=output.answer.trim().slice(0,kind==='note'?800:3000)
  result.sources=[...new Set(output.sources)].filter(i=>Number.isInteger(i)&&evidence[i]).slice(0,10).map(i=>evidence[i])
  return result
}
