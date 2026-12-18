// Render the actual preview with fictional records. This never connects to a live Orca instance.
import {createRequire} from 'node:module'
import {mkdir,readFile} from 'node:fs/promises'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
const {chromium}=createRequire(import.meta.url)('playwright')
const output=resolve(fileURLToPath(new URL('../assets/',import.meta.url)))
await mkdir(output,{recursive:true})
const mark=`<svg viewBox="0 0 128 128" xmlns="http://www.w3.org/2000/svg">
<defs><linearGradient x1="0" y1="0" x2="0.75" y2="1" id="base"><stop stop-color="#8D83FF"/><stop offset=".58" stop-color="#6155DB"/><stop offset="1" stop-color="#4435BD"/></linearGradient></defs>
<rect x="0" y="0" width="128" height="128" rx="29" fill="url(#base)"/>
<rect x="1" y="1" width="126" height="126" rx="28" fill="none" stroke="#FFF" stroke-opacity=".16" stroke-width="2"/>
<rect x="23" y="26" width="34" height="76" rx="9" fill="#F7F6FF"/>
<rect x="68" y="26" width="37" height="31" rx="9" fill="#BDB7FF"/>
<rect x="68" y="68" width="37" height="34" rx="9" fill="#72F2C5"/>
<path d="m77.5 85 6 6 12-13" fill="none" stroke="#183B51" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
try{
  const canvas=await browser.newPage({viewport:{width:512,height:512}})
  await canvas.setContent('<style>*{margin:0}svg{display:block;width:100%}</style>'+mark)
  await canvas.screenshot({path:join(output,'icon.png'),omitBackground:true})
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(5000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto(new URL('../preview.html',import.meta.url).href)
  await page.locator('.card').first().waitFor()
  await page.evaluate(()=>{
    const request=window.orca.plugin.request
    const tasks=[
      ['Atlas','checkout','Review the new payment retry flow','waiting','waiting','Needs a reply',5,'Codex','gpt-5.4','high'],
      ['Lumen','onboarding','Choose the empty state for shared spaces','waiting','blocked','Approval needed',18,'Claude','claude-sonnet-4-6',''],
      ['Relay','events','Check the webhook delivery report','waiting','done','Response ended',42,'Codex','gpt-5.4','medium'],
      ['Lumen','mobile','Polish the offline reading experience','working','working','Working',2,'Claude','claude-sonnet-4-6',''],
      ['Atlas','search','Index product names and search aliases','working','working','Working',7,'Codex','gpt-5.4','high'],
      ['Orbit','desktop','Test keyboard navigation in the sidebar','working','working','Working',12,'Gemini','gemini-3-pro',''],
      ['Relay','sync','Wait for the partner API rollout','held','done','Response ended',26,'Claude','claude-sonnet-4-6',''],
      ['Orbit','docs','Record the team workspace walkthrough','held','done','Response ended',81,'Codex','gpt-5.4','medium'],
      ['Atlas','receipts','Add downloadable PDF receipts','complete','done','Response ended',16,'Codex','gpt-5.4','high'],
      ['Orbit','settings','Save keyboard shortcuts per workspace','complete','done','Response ended',58,'Claude','claude-sonnet-4-6',''],
      ['Lumen','library','Fix cover images in the reading list','complete','done','Response ended',120,'Codex','gpt-5.4','medium']
    ]
    const now=Date.now()
    const rows=tasks.map(([project,workspace,title,lane,status,reason,min,agent,model,effort],i)=>({
      project,repoId:project,workspace,title,lane,status,reason,agent,model,effort,
      id:'sample-'+i,version:'listing',kind:'chat',time:now-min*60000,canOpen:true,
      pinned:i===0,stopToken:lane==='working'?'demo':'',
      ...(i===3?{remote:'Laptop',remoteSessionId:'sample-remote'}:{}),
      ...(i===8?{report:'saved'}:{})
    }))
    window.orca.plugin.request=async(name,input)=>{
      if(name==='board.history') return {entries:[
        {at:now-154*60000,type:'registered',title:tasks[8][2]},
        {at:now-151*60000,type:'working'},
        {at:now-83*60000,type:'complete',round:1,report:'saved',summary:'Added PDF downloads to the order details page. Tax formatting still needs a second pass.'},
        {at:now-49*60000,type:'reopen'},
        {at:now-47*60000,type:'working'},
        {at:now-16*60000,type:'complete',round:2,report:'saved',summary:'Fixed tax rounding and added tests for three currencies. The receipts now match the totals shown at checkout.'}
      ]}
      const data=await request(name,input)
      if(name==='board.view')data.cards=rows
      return data
    }
  })
  await page.locator('#preferences').click()
  await page.locator('#options-save:enabled').waitFor()
  await page.locator('#language').selectOption('en')
  await page.locator('#options-save').click()
  await page.locator('html[lang="en"] [data-id="sample-8"]').waitFor()
  await page.locator('#toast').waitFor({state:'hidden'})
  await page.mouse.move(0,0)
  async function shoot(name) {
    await page.evaluate(()=>document.fonts.ready)
    await page.screenshot({path:join(output,name+'.png')})
  }
  await shoot('board')
  await page.locator('[data-id="sample-8"] .history-button').click()
  await page.locator('#history-feed .event-summary').first().waitFor()
  await page.mouse.move(0,0)
  await shoot('history')
  await page.locator('#history-close').click()
  await page.locator('#list').click()
  await page.locator('#compact').click()
  await page.evaluate(()=>document.documentElement.classList.add('dark'))
  await page.mouse.move(0,0)
  await shoot('compact')
  if (errors.length) throw errors[0]
  const product=(await readFile(join(output,'board.png'))).toString('base64')
  await canvas.setViewportSize({width:1600,height:1000})
  await canvas.setContent(`<!doctype html><style>
    *{box-sizing:border-box}body{margin:0;color:white;background:radial-gradient(ellipse at 86% 78%,#4c448f 0%,transparent 62%),radial-gradient(ellipse at 6% 18%,#302e69,transparent 64%),#14152f;font:400 36px "Segoe UI";overflow:hidden}
    .mesh{position:absolute;inset:0;background:radial-gradient(#c8c8ff33 1px,transparent 1.6px) 0 0/26px 26px;mask-image:linear-gradient(110deg,transparent 10%,black 86%)}
    header{display:flex;align-items:center;gap:36px;margin:88px 96px 72px;position:relative}
    svg{width:152px;height:152px;filter:drop-shadow(0 12px 24px #130f3a59)}
    h1{font-size:88px;line-height:1;margin:0 0 16px;font-weight:700;letter-spacing:-4px}
    p{font-size:36px;margin:0;color:#d9d8fa;letter-spacing:-.8px}
    .signal{display:flex;gap:13px;align-items:end;margin-left:auto;margin-right:14px;height:110px}
    i{display:block;width:18px;border-radius:14px;background:#FFBD67;height:49%}
    i:nth-child(2){height:92%;background:#72abff}i:nth-child(3){height:35%;background:#afa2ff}i:nth-child(4){height:72%;background:#69e6c0}
    .frame{margin:0 80px;padding:12px;border:1px solid #bab4ff69;background:#dad8ff21;border-radius:32px;position:relative;box-shadow:0 20px 76px #0a092574}
    img{display:block;width:100%;border-radius:20px}
  </style><div class="mesh"></div><header>${mark}<div><h1>Session Tracker</h1><p>Track agent sessions across Orca workspaces.</p></div><div class="signal"><i></i><i></i><i></i><i></i></div></header><div class="frame"><img src="data:image/png;base64,${product}"></div>`)
  await canvas.evaluate(async()=>{await document.fonts.ready;await document.images[0].decode()})
  await canvas.screenshot({path:join(output,'cover.png')})
}finally{await browser.close()}
