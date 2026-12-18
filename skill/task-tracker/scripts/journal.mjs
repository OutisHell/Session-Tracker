import { locked,readState,writeState,readIndex } from './registry.mjs'
import { containsSecret, readTasks, validId } from './tasks.mjs'
import { languages, languageCode } from './languages.mjs'

// Shared by the board and the reporting session. Callers serialize writes with
// the same lock as task registration. No transcript, prompt or terminal output.
function filename(id) {
  if (!validId(id)) throw new Error('Invalid session')
  return id+'.history'
}
export async function readJournal(dir,id) {
  const data=await readState(dir,filename(id),{entries:[]})
  if (!Array.isArray(data?.entries)) throw new Error('Invalid history')
  return data
}
export const saveJournal=(dir,id,data)=>writeState(dir,filename(id),data)
export const lastRound=h=>h.entries.findLast(e=>e.type==='complete' && e.assignment===h.assignment && e.round)

export async function reportFor(dir,id,key,text) {
  return locked(dir,async()=>{
    const h=await readJournal(dir,id)
    const job=h.guard, entry=lastRound(h)
    const done=(await readIndex(dir)).done.get(id)
    if (!job || !key || key!==job.key || job.until<=Date.now() || entry?.report!=='pending' ||
        !done || done.at!==h.closed || done.version!==h.version ||
        !(await readTasks(dir)).tasks.some(t=>t.id===id && t.version===h.version))
      throw new Error('No pending report for this session and task')
    if (text===undefined) {
      const previous=h.entries.findLast(e=>e.assignment===h.assignment && e.type==='complete' && e.round<entry.round && e.summary)
      const title=h.entries.findLast(e=>e.title)?.title
      return {language:languages[languageCode(job.language)],title,round:entry.round,
        through:new Date(entry.at).toISOString(),
        previous:previous?{at:new Date(previous.at).toISOString(),summary:previous.summary}:null}
    }
    const value=typeof text==='string'?text.trim().replace(/\r\n?/g,'\n'):''
    if (!value || value.length>800 || containsSecret(value))
      throw new Error('Use 1–800 characters without secrets')
    entry.summary=value
    entry.report='saved'
    // Keep the turn guard until Orca observes the final response.
    job.received=Date.now()
    await saveJournal(dir,id,h)
    return {saved:true,round:entry.round}
  })
}
