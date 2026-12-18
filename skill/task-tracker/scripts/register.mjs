import { currentSession, summary } from './tasks.mjs'
import { registerHere, readPolicy } from './registry.mjs'
import { languages } from './languages.mjs'

try {
  if (process.argv[2]==='--language' && process.argv.length===3) {
    const {language}=await readPolicy()
    console.log(JSON.stringify({language,name:languages[language]}))
    process.exit(0)
  }
  const automatic = process.argv[2] === '--auto'
  if (automatic && (await readPolicy()).registration === 'manual') process.exit(0)
  const title = summary(process.argv.slice(automatic ? 3 : 2).join(' '))
  const task = await registerHere(await currentSession(),title,automatic)
  if (!task.skipped) console.log(JSON.stringify({ registered: true, session: task.id, title: task.title }))
} catch (error) {
  // A CLI exception may include its entire stdout. Do not print chat previews.
  console.error(error.code || error instanceof SyntaxError
    ? 'Session Tracker에 등록하지 못했습니다. 오르카 연결과 저장 경로를 확인해 주세요.'
    : error.message)
  process.exitCode = 1
}
