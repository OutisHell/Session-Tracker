// Build a sandboxed, read-only gallery panel with the real UI and fictional
// data. Do not copy a worker, agent credentials or any of the user's records.
import {cp, mkdir, readFile, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {boardLocale} from '../src/locales.mjs'
import {profileModel} from '../src/profiles.mjs'
import {readProjectIcons} from '../src/project-icons.mjs'

function example(locale,profiles,projectIcons) {
  window.__sample=true
  const tasks=[
    ['Atlas','checkout','Review the new payment retry flow','waiting','waiting','Needs a reply',5,'Codex','gpt-5.4','high'],
    ['Lumen','onboarding','Choose the empty state for shared spaces','waiting','blocked','Approval needed',18,'Claude','claude-sonnet-4-6',''],
    ['Relay','events','Check the webhook delivery report','waiting','done','Response ended',42,'Codex','gpt-5.4','medium'],
    ['Lumen','mobile','Polish the offline reading experience','working','working','Working',2,'Claude','claude-sonnet-4-6',''],
    ['Atlas','search','Index product names and search aliases','working','working','Working',7,'Codex','gpt-5.4','high'],
    ['Orbit','desktop','Test keyboard navigation in the sidebar','working','working','Working',12,'Gemini','gemini-3-pro',''],
    ['Relay','sync','Wait for the partner API rollout','held','done','Response ended',26,'Claude','claude-sonnet-4-6',''],
    ['Orbit','docs','Record the team workspace walkthrough','held','done','Response ended',81,'Codex','gpt-5.4','medium'],
    ['Atlas','receipts','Add downloadable PDF receipts','complete','done','Response ended',0,'Codex','gpt-5.4','high'],
    ['Orbit','settings','Save keyboard shortcuts per workspace','complete','done','Response ended',58,'Claude','claude-sonnet-4-6',''],
    ['Lumen','library','Fix cover images in the reading list','complete','done','Response ended',120,'Codex','gpt-5.4','medium']
  ]
  const now=Date.now()
  const rows=tasks.map(([project,workspace,title,lane,status,reason,min,agent,model,effort],i)=>({
    project,repoId:project,workspace,title,lane,status,reason,agent,model,effort,
    id:'sample-'+i,version:'listing',kind:i===5?'terminal':'chat',time:now-min*60000,canOpen:true,
    pinned:i===0,stopToken:i===5?'demo':'',
    ...(i===3?{remote:'Laptop',remoteSessionId:'sample-remote'}:{}),
    ...(i===8?{report:'saved'}:{})
  }))
  rows[4].children=[
    {...rows[4],id:'index-test',kind:'terminal',stopToken:'demo',workspace:'search-tests',title:'Test misspellings in product names'},
    {...rows[0],id:'index-audit',workspace:'catalog',pinned:false,title:'Review duplicate search aliases'},
    {...rows[4],id:'index-check',kind:'terminal',stopToken:'demo',workspace:'benchmark',title:'Measure lookup time on the full catalog'}
  ]
  const settings={language:'en',registration:'manual',completionReport:true}
  window.listingBoard={
    storage:{async get(){},async set(){}},
    plugin:{
      on(){},
      async request(name,input) {
        if(name==='board.view') return {cards:rows,settings,profiles,projectIcons,locale,warning:'',lastSync:now,choices:[],worktrees:[]}
        if(name==='board.history') return {entries:[
          {at:now-154*60000,type:'registered',title:tasks[8][2]},
          {at:now-151*60000,type:'working'},
          {at:now-83*60000,type:'complete',round:1,report:'saved',summary:'Added PDF downloads to the order details page. Tax formatting still needs a second pass.'},
          {at:now-49*60000,type:'reopen'},
          {at:now-47*60000,type:'working'},
          {at:rows[8].time,type:'complete',round:2,report:'saved',summary:'Fixed tax rounding and added tests for three currencies. The receipts now match the totals shown at checkout.'}
        ]}
        if(name==='board.settings') return settings
        return {}
      }
    }
  }
}

export async function prepareGallery(directory) {
  const manifest=JSON.parse(await readFile(new URL('../orca-plugin.json',import.meta.url),'utf8'))
  const {id,name,version,manifestVersion,pluginApi,engines,description}=manifest
  const fixture={id,name,version,manifestVersion,pluginApi,engines,description,
    execution:'sandboxed-ui',contributes:{panels:manifest.contributes.panels},capabilities:[]}
  const profiles=profileModel()
  const icons=await readProjectIcons(['Atlas'],async()=>({repos:[
    {id:'Atlas',repoIcon:{type:'lucide',name:'mountain-snow'}}
  ]}))
  const data=[boardLocale('en'),profiles.summary(profiles.initial()),icons]
  await mkdir(directory)
  await cp(new URL('../ui/',import.meta.url),join(directory,'ui'),{recursive:true})
  const board=join(directory,'ui/board.js')
  const page=join(directory,'ui/board.html')
  const script=await readFile(board,'utf8')
  const html=await readFile(page,'utf8')
  await writeFile(board,script.replace('const api = window.orca','const api = window.listingBoard'))
  await writeFile(page,html.replace('<body data-welcome>','<body>')
    .replace('<script src="board.js">','<script src="example.js"></script><script src="board.js">'))
  await writeFile(join(directory,'ui/example.js'),'('+example+')(...'+JSON.stringify(data)+')')
  await writeFile(join(directory,'orca-plugin.json'),JSON.stringify(fixture,null,2))
}
