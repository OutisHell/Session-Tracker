// Exercise the installed Codex CLI and structured output against a loopback-only
// model fixture. No real account, Orca session, user prompt or inference is involved.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:http'
import { spawn, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { savePolicy } from '../skill/task-tracker/scripts/registry.mjs'
import { mkdtemp, rm, mkdir, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runSummary,runRecords } from '../src/summarize.mjs'

test('task-tracker can read the summary language without opening a session or writing a task',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'board-skill-lang-'))
  try {
    const path=join(dir,'.orca-task-tracker','tasks')
    await mkdir(path,{recursive:true})
    await savePolicy(path,{language:'pt-BR'})
    const script=fileURLToPath(new URL('../skill/task-tracker/scripts/register.mjs',import.meta.url))
    const result=execFileSync(process.execPath,[script,'--language'],{encoding:'utf8',env:{...process.env,USERPROFILE:dir,HOME:dir,ORCA_CLI_COMMAND:join(dir,'no-cli')}})
    assert.deepEqual(JSON.parse(result),{language:'pt-BR',name:'Brazilian Portuguese'})
    assert.deepEqual(await readdir(path),['settings.state'])
  } finally {await rm(dir,{recursive:true,force:true})}
})

test('Codex CLI accepts the summary arguments and returns structured UTF-8',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'board-cli-'))
  const expected=[{index:0,title:'Fix the checkout screen'}]
  let body,err='',response={tasks:expected}
  const server=createServer(async (req,res)=>{
    if (!req.url.startsWith('/v1/responses')) {res.writeHead(404); res.end(); return}
    const chunks=[]
    for await (const b of req) chunks.push(b)
    body=JSON.parse(Buffer.concat(chunks).toString())
    res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'close'})
    const event=(type,data)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n')
    const message={id:'msg_demo',type:'message',role:'assistant',status:'completed',
      content:[{type:'output_text',text:JSON.stringify(response),annotations:[]}]}
    event('response.created',{response:{id:'resp_demo',status:'in_progress',output:[]}})
    event('response.output_item.added',{output_index:0,item:{...message,status:'in_progress',content:[]}})
    event('response.output_text.delta',{item_id:message.id,output_index:0,content_index:0,delta:message.content[0].text})
    event('response.output_item.done',{output_index:0,item:message})
    event('response.completed',{response:{id:'resp_demo',status:'completed',output:[message]}})
    res.end()
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const base='http://127.0.0.1:'+server.address().port+'/v1'
  function launch(exe,args,opts) {
    const env=Object.fromEntries(Object.entries(opts.env).filter(([k])=>/^(PATH|PATHEXT|SYSTEMROOT|WINDIR|TEMP|TMP|COMSPEC|LOCALAPPDATA)$/i.test(k)))
    Object.assign(env,{CODEX_HOME:dir,HOME:dir,USERPROFILE:dir})
    const fixture=['-c','model_provider="fixture"','-c','model="gpt-5.4"',
      '-c','model_providers.fixture={name="Fixture", base_url="'+base+'", wire_api="responses", request_max_retries=0, stream_max_retries=0}']
    const child=spawn(exe,[args[0],...fixture,...args.slice(1)],{...opts,env,cwd:dir,timeout:20000,stdio:['pipe','pipe','pipe']})
    child.stderr.on('data',s=>{err+=s.toString()})
    return child
  }
  try {
    const result=await runSummary([{index:0,label:'가상 세션',requests:['예시 화면을 수정해줘']}],undefined,launch,'en')
      .catch(e=>{throw Error(e.message+' '+err.slice(-1200))})
    assert.deepEqual(result,expected)
    assert.ok(JSON.stringify(body.input).includes('가상 세션'))
    assert.ok(JSON.stringify(body.input).includes('English'))
    assert.ok(body.text.format.schema.properties.tasks)
    response={answer:'과거 기록에서 확인했어요.',sources:[0]}
    assert.deepEqual(await runRecords({kind:'question',events:[{index:0,title:'가상 업무 기록'}]},undefined,'ko',launch),response)
    assert.ok(body.text.format.schema.properties.sources)
    assert.ok(JSON.stringify(body.input).includes('가상 업무 기록'))
    assert.ok(JSON.stringify(body.input).includes('Korean'))
  } finally {
    server.closeAllConnections()
    server.close()
    await rm(dir,{recursive:true,force:true,maxRetries:4})
  }
})
