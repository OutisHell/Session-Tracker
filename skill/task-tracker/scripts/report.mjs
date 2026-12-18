import { currentSession, tasksPath } from './tasks.mjs'
import { reportFor } from './journal.mjs'

try {
  const [action,key,text,...rest]=process.argv.slice(2)
  if (!key || rest.length || !(action==='context' && text===undefined || action==='submit' && text!==undefined))
    throw new Error('Usage: report.mjs context <key> | submit <key> "<summary>"')
  const {id}=await currentSession()
  console.log(JSON.stringify(await reportFor(tasksPath,id,key,text)))
} catch (error) {
  console.error(error.code?'Cannot access local session or report':error.message)
  process.exitCode=1
}
