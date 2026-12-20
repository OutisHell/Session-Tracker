// Build a single, offline, interactive preview using the real panel and fictional sessions.
import { readFile, writeFile } from 'node:fs/promises'
import { readProjectIcons } from '../src/project-icons.mjs'
const read = name => readFile(new URL('../ui/' + name, import.meta.url), 'utf8')

import { boardLocale } from '../src/locales.mjs'
import { profileModel } from '../src/profiles.mjs'
function sampleBridge(projectIcons,packs,profiles) {
  window.__sample = true
  let state=JSON.parse(sessionStorage.getItem('profiles')||'null') || profiles.initial()
  const now = Date.now()
  const samples = [
    ['Atlas', 'checkout', '결제 재시도 화면의 문구 검토', 'waiting', '답변 필요', 3, 'Codex'],
    ['Daybook', 'mobile', '주간 리포트 알림이 두 번 오는 문제 수정', 'done', '응답 종료', 16, 'Claude'],
    ['Studio', 'export', '이미지 내보내기 형식별 품질 비교', 'blocked', '승인·입력 필요', 49, 'Codex'],
    ['Daybook', 'search-v2', '한글 검색 결과의 정렬 순서 개선', 'working', '작업 중', 5, 'Codex'],
    ['Atlas', 'design-system', '다크 모드에서 버튼 색상 대비 확인', 'working', '작업 중', 25, 'Claude'],
    ['Studio', 'docs', '첫 프로젝트 시작 가이드 정리', 'done', '응답 종료', 32, 'Codex', true],
    ['Atlas', 'accounts', '로그인 오류 메시지에 해결 방법 추가', 'done', '응답 종료', 121, 'Claude', true]
  ]
  const cards = samples.map(([project,workspace,title,status,reason,minutes,agent,complete],i) => ({
    project, repoId:project, workspace, title, status, reason, agent, lane:complete?'complete':status==='working'?'working':'waiting',
    time: now - minutes * 60000, id: ['83a67c','eb04ba','53f204','21b59d','422bc0','c185ff','43745f'][i],
    model:agent==='Codex'?'gpt-5.4':'claude-sonnet-4-6',effort:'high',stopToken:status==='working' && i===3?'example':'',
    canOpen:true, version:'demo', kind:i === 1 || i === 3 ? 'terminal' : 'chat'
  }))
  Object.assign(cards[4],{mainStatus:'done',internalRunning:2,busy:true,reason:'내부 작업 중 2개',stopToken:''})
  Object.assign(cards[1],{remote:'MacBook',remoteSessionId:'remote-demo'})
  let enabled=true
  const pool = [
    { id:'17bdaa', project:'Studio', workspace:'gallery', agent:'Codex', label:'갤러리 필터 개선' },
    { id:'2c4aef', project:'Atlas', workspace:'cart', agent:'Codex', label:'장바구니 결제 흐름 점검' },
    { id:'c50f21', project:'Daybook', workspace:'weekly', agent:'Claude', label:'달력 주간 보기 개선' }
  ]
  const links = new Map()
  const defaultPath='C:/Demo/.orca-task-tracker/tasks'
  let folder=defaultPath
  const settings = {language:'ko',registration:'ai',projectScope:'all',projectNames:'',updateMode:'completed',excludeBots:false,resumeDone:true,completionReport:true}
  const logs=new Map()
  const integration={skill:'absent',hook:'absent',node:true,codex:true}
  if(new URLSearchParams(location.search).has('setup')) {
    document.body.dataset.welcome=''
    settings.completionReport=false
    settings.registration='manual'
  }
  const archived=new Map()
  const history=c=>{
    if (!logs.has(c.id)) {
      const events=[{type:'registered',at:c.time-3600000,title:c.title},{type:'working',at:c.time-3150000},
        {type:c.status,at:c.time}]
      if(c.lane==='complete') {
        c.report=c.id==='c185ff'?'failed':'saved'
        events.push({type:'complete',at:c.time,round:1,report:c.report,summary:c.report==='saved'?c.title:''})
      }
      logs.set(c.id,events)
    }
    return logs.get(c.id)
  }
  cards.forEach(history)
  function add(id,title) {
    const index=pool.findIndex(s=>s.id===id)
    if (index<0) return
    const [session]=pool.splice(index,1)
    archived.delete(id)
    cards.unshift({...session,title:title || session.label,lane:'working',status:'working',reason:'작업 중',time:Date.now(),canOpen:true,kind:'chat',version:'demo',stopToken:'',model:'gpt-5.4'})
  }
  window.orca = { storage:{
    async get(key) { return sessionStorage.getItem(key) },
    async set(key,value) { sessionStorage.setItem(key,value) }
  },plugin: {
    on() {},
    async request(name, input) {
        if(name==='board.locale')return packs[input.language] || packs.ko
      if(name==='board.setup'){
        if(input.action==='install' && input.confirm){integration.skill='managed'; if(input.auto) integration.hook='managed'}
        if(input.action==='remove' && input.confirm) integration.skill=integration.hook='absent'
        if(input.action==='disable' && input.confirm) integration.hook='absent'
        return {...integration}
      }
      if (name==='board.remotes') {
        if (input.enabled) enabled=input.enabled.includes('mac')
        return {servers:[{name:'MacBook',key:'mac',enabled}]}
      }
      if (name==='board.storage') {
        if (input.action==='change') {
          if(!/^(?:[a-z]:[\\/]|\/)/i.test(input.path)) throw new Error('비어 있는 다른 로컬 폴더의 전체 경로를 입력해 주세요.')
          folder=input.path
        }
        return {path:folder,defaultPath,canBrowse:false}
      }
      if (name === 'board.profiles') {
        const catalog=profiles.catalog([...pool,...cards].map(c=>({...c,projectKey:c.project,repoId:c.project})),state)
        if (!input.action) return structuredClone({...state,catalog,icons:projectIcons})
        state=profiles.change(state,input,catalog,crypto.randomUUID())
        sessionStorage.setItem('profiles',JSON.stringify(state))
        return profiles.summary(state)
      }
      if (name === 'board.view') {
        if (Object.values(input).includes(undefined)) throw new Error('Invalid panel request')
        const allowed=profiles.allowed(state), visible=c=>(!c.remote || enabled) && (!allowed || allowed.has(c.project))
        const scoped=cards.filter(visible), ids=new Set(scoped.map(c=>c.id))
        const local=new Map([...links].filter(([a,b])=>ids.has(a)&&ids.has(b)))
        const outside=c=>({outsideParent:links.has(c.id)&&!local.has(c.id),
          outsideChildren:[...links].filter(([id,p])=>p===c.id&&!ids.has(id)).length})
        const choices = [...pool.filter(visible),...scoped.map(c=>({...c,...outside(c),registered:true,parent:local.get(c.id),
          parentTitle:scoped.find(p=>p.id===local.get(c.id))?.title,coordinator:[...links.values()].includes(c.id)}))]
        for (const s of choices) {
          s.projectKey=s.project
          s.worktreeKey=s.project+'/'+s.workspace
        }
        const worktrees=choices.map(({project,workspace,projectKey,worktreeKey})=>({project,workspace,projectKey,worktreeKey}))
        if (visible({project:'Studio'})) worktrees.push({project:'Studio',workspace:'empty-tree',projectKey:'Studio',worktreeKey:'Studio/empty-tree'})
        const roots=scoped.filter(c=>!local.has(c.id)).map(c=>{
          const children=scoped.filter(x=>local.get(x.id)===c.id)
          if (!children.length) return {...c,...outside(c)}
          const running=[c,...children].filter(x=>x.status==='working').length
          const needs=[c,...children].filter(x=>['blocked','waiting','failed'].includes(x.status)).length
          return {...c,...outside(c),children,running,needs,lane:!running && ['held','complete'].includes(c.lane)?c.lane:needs?'waiting':running?'working':c.lane}
        })
        const byPin=(a,b)=>Number(!!b.pinned)-Number(!!a.pinned)
        for(const root of roots) root.children?.sort(byPin)
        return structuredClone({cards:roots.sort(byPin),choices,worktrees,projectIcons,settings,profiles:profiles.summary(state),
          locale:input.knownLanguage===settings.language ? null : packs[settings.language],warning:'',lastSync:now})
      }
      if (name === 'board.settings') return Object.assign(settings,input.value)
      if (name==='board.records' || name==='board.insights') {
        const allowed=profiles.allowed(state)
        const items=[...cards,...archived.values()].filter(c=>(!c.remote||enabled) && (!allowed||allowed.has(c.project)))
          .map(c=>({...c,projectKey:c.project,canOpen:!c.archived}))
        if (name==='board.records') return structuredClone({items,profile:state.active,revision:state.revision})
        const selected=items.filter(r=>(!input.id || input.id===r.id) && (!input.projectKey || input.projectKey===r.project))
        const stats={tasks:selected.length,completed:selected.filter(c=>c.lane==='complete').length,archived:selected.filter(c=>c.archived).length}
        const sources=selected.slice(0,2).map(c=>({...c,offset:history(c).length-1,at:history(c).at(-1).at}))
        return {stats,sources,answer:'미리보기 예시 · '+(sources[0]?.title||'')+' 업무의 진행 상황을 확인했습니다.'}
      }
      if (name==='board.archive') {
        const old=archived.get(input.id)
        if(!old || old.version!==input.version) throw new Error()
        if(input.action==='restore') {
          history(old).push({type:'restore',at:Date.now()})
          const index=pool.findIndex(c=>c.id===old.id)
          if(index>=0) pool.splice(index,1)
          cards.unshift({...old,archived:false,canOpen:true})
        } else if(input.action==='purge' && input.confirm) logs.delete(input.id)
        else throw new Error()
        archived.delete(input.id)
        return {ok:true}
      }
      if (name === 'board.remove') {
        if (input.note?.includes('token=')) throw new Error('마지막 요약에서 비밀번호나 인증 키를 빼 주세요.')
        for (const {id} of input.items) {
          const index=cards.findIndex(c=>c.id===id)
          if (index<0) continue
          const [old]=cards.splice(index,1)
          const archivedAt=Date.now()
          archived.set(id,{...old,archived:true,archivedAt})
          history(old).push({type:'archive',at:archivedAt,summary:input.note})
          pool.push({id,project:old.project,agent:old.agent,workspace:old.workspace,label:old.label||old.title})
          for(const [child,parent] of links) if(child===id || parent===id) links.delete(child)
        }
        return {removed:input.items.length}
      }
      if (name === 'board.batch') {
        for (const id of input.ids) add(id)
        return {registered:input.ids.length,fallback:0,skipped:0}
      }
      if (name === 'board.group') {
        const toSummarize=input.summarizeNew ? input.add.filter(id=>pool.some(c=>c.id===id)) : []
        for (const id of input.remove) links.delete(id)
        for (const id of input.add) { add(id); links.set(id,input.parent) }
        return {ok:true,toSummarize}
      }
      if (name === 'board.register') {
        add(input.id,input.title)
        return {ok:true}
      }
      const card = cards.find(c => c.id === input.id) || archived.get(input.id)
      const events=history(card)
      if(name==='board.history') return structuredClone({entries:events,report:card.report||''})
      if(input.action==='retry-report') {
        card.report='saved'
        Object.assign(events.at(-1),{report:'saved',summary:'프로젝트 생성부터 첫 실행까지의 안내를 정리했어요.'})
        return {ok:true}
      }
      if (input.action==='pin' || input.action==='unpin') {
        card.pinned=input.action==='pin'
        return {ok:true}
      }
      if (input.action==='stop') {
        Object.assign(card,{status:'failed',lane:'waiting',reason:'실패·중단',stopToken:''})
        return {message:'예시 작업을 중단했어요.'}
      }
      if (input.action === 'open') return {message:'미리보기에서는 실제 세션으로 이동하지 않아요.'}
      const event={type:input.action,at:Date.now()}
      if(input.action==='complete' && settings.completionReport) {
        card.report='saved'
        Object.assign(event,{round:1,report:'saved',summary:'결제 실패 후 다시 시도하는 방법을 안내하도록 문구를 수정했어요. 모바일 화면에서도 확인했어요.'})
      } else if (input.action==='reopen') card.report=''
      events.push(event)
      if (input.action === 'edit') {card.title = input.title;event.title=input.title}
      else { card.lane = input.action === 'complete' ? 'complete' : input.action==='hold' ? 'held' : 'waiting'; card.time=Date.now() }
      return {ok:true}
    }
  }}
}
const css = await read('board.css'), script = await read('board.js'), manage = await read('manage.js'), brands = await read('brands.js')
const projectIcons=await readProjectIcons(['Atlas','Daybook'],async()=>({repos:[
  {id:'Atlas',repoIcon:{type:'lucide',name:'mountain-snow'}},
  {id:'Daybook',repoIcon:{type:'emoji',emoji:'📒'}}
]}))
const i18n=await read('i18n.js')
const profileUI=await read('profiles.js')
const historyUI=await read('history.js')
const recordsUI=await read('records.js')
const setupUI=await read('setup.js')
const packs=Object.fromEntries(boardLocale('ko').options.map(([code])=>[code,boardLocale(code)]))
const html = (await read('board.html'))
  .replace('<body data-welcome>','<body>')
  .replace('<link rel="stylesheet" href="board.css">', () => '<style>' + css + '</style>')
  .replace('<script src="brands.js"></script>', () => '<script>' + brands + '</script>')
  .replace('<script src="i18n.js"></script>', () => '<script>' + i18n + '</script>')
  .replace('<script src="profiles.js"></script>', () => '<script>' + profileUI + '</script>')
  .replace('<script src="history.js"></script>', () => '<script>' + historyUI + '</script>')
  .replace('<script src="records.js"></script>', () => '<script>' + recordsUI + '</script>')
  .replace('<script src="setup.js"></script>', () => '<script>' + setupUI + '</script>')
  .replace('<script src="manage.js"></script>', () => '<script>' + manage + '</script>')
  .replace('<script src="board.js"></script>', () => '<script>(' + sampleBridge + ')('+JSON.stringify(projectIcons)+','+JSON.stringify(packs).replaceAll('<','\\u003c')+',('+profileModel+')())</script><script>' + script + '</script>')
await writeFile(new URL('../preview.html',import.meta.url),html)
