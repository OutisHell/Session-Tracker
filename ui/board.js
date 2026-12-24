(() => {
  'use strict'
  const $ = id => document.getElementById(id)
  const api = window.orca
  const {t,fmt,message,install}=window.boardI18n
  const board = $('board')
  const lanes = [
    ['waiting','내 확인 대기','clock','확인할 업무가 없어요.'],
    ['working','작업 중','activity','진행 중인 업무가 없어요.'],
    ['held','보류','hold','나중에 할 업무를 보류해 두세요.'],
    ['complete','완료','circle','완료한 업무가 여기에 쌓여요.']
  ]
  const paths = {
    info:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v.3',
    error:'M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3Z M12 9v4m0 3.5v.2',
    spark:'M11 3c.9 6 2 7.1 8 8-6 .9-7.1 2-8 8-.9-6-2-7.1-8-8 6-.9 7.1-2 8-8ZM19 2v5m-2.5-2.5h5M5 16v5m-2.5-2.5h5',
    archive:'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
    send:'M12 20V4m-7 7 7-7 7 7',
    cloud:'M6.5 18.5a4.5 4.5 0 0 1-.8-8.93A6.5 6.5 0 0 1 18.4 9a4.8 4.8 0 0 1-.7 9.5Z',
    offline:'M3 3l18 18M9.8 5.2A6.5 6.5 0 0 1 18.4 9a4.8 4.8 0 0 1 3 7.3M6.5 9.5a4.5 4.5 0 0 0 0 9h10.8',
    folder:'M3 5h7l2 3h9v11H3zM3 10h18',
    history:'M3 11a9 9 0 1 1 2 7M3 4v7h6M12 7v5l3 2',
    hold:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM9.5 9v6m5-6v6',
    chevron:'m9 6 6 6-6 6',
    compact:'M12 2v5m-3-3 3 3 3-3M4 10h16M4 14h16M12 22v-5m-3 3 3-3 3 3',
    more:'M5 12h.5M12 12h.5M19 12h.5',
    pin:'M8 3h8m-1 0v6l4 4v2H5v-2l4-4V3m3 12v7',
    detach:'M8 3H3v18h5M12 12h9m-4-4 4 4-4 4',
    trash:'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
    stop:'M6 6h12v12H6z',
    settings:'M4 7h5m4 0h7M4 17h10m4 0h2M9 4h4v6H9zM14 14h4v6h-4z',
    layers:'m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
    branch:'M6 3v12m0 0a3 3 0 1 0 .01 0M18 9a3 3 0 1 0-.01 0M18 9c0 6-3 9-9 9',
    group:'M3 3h6v6H3zM15 15h6v6h-6zM6 9v9h9M15 7h6m-3-3v6',
    kanban: 'M4 4h16v16H4z M9.3 4v16M14.7 4v16 M6.6 8v5M12 8v2M17.4 8v7',
    list:'M4 6h.1M4 12h.1M4 18h.1M8 6h12M8 12h12M8 18h12',
    plus:'M12 5v14M5 12h14',close:'M6 6l12 12M6 18 18 6',
    search:'M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0ZM15.5 15.5 21 21',
    refresh:'M20 10a8 8 0 1 0-1.7 7M20 4v6h-6',
    clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',
    activity:'M2 12h5l3-8 4 16 3-8h5',
    circle:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 12l3 3 5-6',
    check:'M5 12l4 4L19 6', jump:'M6 18 18 6M7 6h11v11',
    undo:'M4 11a8 8 0 1 1 1 6M4 4v7h7',
    edit:'M4 16 16 4a2.83 2.83 0 0 1 4 4L8 20H4zM14 6l4 4',
    terminal:'M4 5h16v14H4zM7 9l3 3-3 3m6 0h3',
    chat:'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-6 3v-3a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2ZM8 9h8M8 13h5'
  }
  function outlineIcon() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg')
    for (const [k,v] of Object.entries({ viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':'1.8','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true' })) svg.setAttribute(k,v)
    return svg
  }
  function icon(name) {
    const svg=outlineIcon()
    const path = document.createElementNS(svg.namespaceURI,'path')
    path.setAttribute('d',paths[name])
    svg.append(path)
    return svg
  }
  document.querySelectorAll('[data-icon]').forEach(e => e.append(icon(e.dataset.icon)))
  function el(tag, cls, text) {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    if (text != null) e.textContent = text
    return e
  }
  function button(label, glyph, title, fn, cls) {
    const b = el('button',cls)
    b.type = 'button'
    if (glyph) b.append(icon(glyph))
    if (label) b.append(el('span','',label))
    b.title = title
    b.setAttribute('aria-label',title)
    b.onclick = fn
    return b
  }

  let rows = [], mode = 'kanban', active = 'waiting', editing, drag, toastTimer, timer
  let projectIcons={}
  let loading = false, again = false, forceAgain = false, signature = '', busy = false
  const form = $('form'), manager=$('manager')
  const expanded = new Set()
  const modes=['kanban','list']
  const modeKey=api?.document?'view-editor':'view-panel'
  const foldKey=modeKey+'-collapsed'
  const collapsed=new Set(), filteredCollapsed=new Set()
  let foldsChanged=false
  const foldSet=()=>$('search').value.trim() || $('project').value ? filteredCollapsed : collapsed
  let menuId, modeChanged=false, compact=false
  const checked = new Map()
  let selecting=false, pickable=[]
  const narrow=matchMedia('(max-width:959px)')
  const allRows=()=>rows.flatMap(c=>[c,...(c.children||[])])
  const profiles=window.createProfiles({$,api,el,toast,load,projectTile,remoteMark})
  const timeline=window.createTimeline({$,api,el,button,load})
  const records=window.createRecords({$,api,el,button,load,timeline,act,remoteMark})
  function currentChoices() {
    const folded=foldSet()
    return pickable.filter(({lane})=>mode==='list' ? !folded.has(lane) : !narrow.matches || lane===active).map(x=>x.card)
  }
  function countSelected() {
    $('selection').hidden=!selecting
    $('select-mode').setAttribute('aria-pressed',String(selecting))
    $('select-mode').querySelector('span').textContent=selecting?t('선택 중'):t('선택 제거')
    $('select-mode').title=selecting?t('선택 모드 종료'):t('보드에서 제거할 업무 선택')
    $('select-mode').disabled=!rows.length && !selecting
    board.classList.toggle('selecting',selecting)
    if (!selecting) return
    const items=currentChoices(), n=items.filter(c=>checked.has(c.id)).length
    $('selected-count').textContent=fmt(t('선택한 업무 {0}개'),checked.size)
    $('delete-cards').disabled=!checked.size
    $('all-cards').disabled=!items.length
    $('all-cards').checked=!!n && n===items.length
    $('all-cards').indeterminate=n>0 && n<items.length
    $('all-cards').parentNode.lastChild.textContent=mode==='kanban' && narrow.matches?t('현재 열 전체'):
      mode==='list' && foldSet().size?t('펼친 항목 전체'):t('전체 선택')
    for (const box of board.querySelectorAll('.card-check')) {
      box.checked=checked.has(box.value)
      box.closest('.child,.card').classList.toggle('picked',box.checked)
    }
  }
  function toggleSelection(on) {
    selecting=on
    checked.clear()
    render()
  }
  function checkbox(c) {
    const box=el('input','card-check')
    box.type='checkbox'
    box.value=c.id
    box.setAttribute('aria-label',c.title+' · '+t('선택'))
    box.onchange=()=>{
      if (box.checked) checked.set(c.id,c.version)
      else checked.delete(c.id)
      countSelected()
    }
    return box
  }
  function confirmOperation(cards,stop=false) {
    if (!cards.length || busy || $('review').open) return
    const card=cards[0], accept=$('review-accept')
    const ids=new Set(cards.map(c=>c.id))
    const detached=cards.flatMap(c=>c.children||[]).filter(c=>!ids.has(c.id)).length +
      cards.reduce((n,c)=>n+(c.outsideChildren||0),0)
    $('review-title').textContent=stop?t('현재 작업을 중단할까요?'):fmt(t('업무 {0}개를 보드에서 제거할까요?'),cards.length)
    $('review-items').replaceChildren(...cards.map(c=>el('li','',c.title+' · '+c.id.slice(0,6))))
    $('review-info').textContent=stop?
      t('이 터미널에 중단 신호를 한 번 보냅니다. 실행 중인 프로그램이 종료될 수 있습니다.')+' '+t('다른 세션에는 요청을 보내지 않습니다. 이미 적용한 변경은 남습니다.'):
        t('추적을 멈추고 이력과 완료 보고를 보관함에 남깁니다. 오르카 세션은 그대로 유지됩니다.')+
      (detached?' '+fmt(t('선택하지 않은 하위 세션 {0}개는 독립 카드로 남습니다.'),detached):'')
    $('review-error').textContent=''
    accept.textContent=stop?t('작업 중단'):t('보드에서 제거')
    accept.className=stop?'danger':'primary'
    records.prepareNote(!stop && cards.length===1 ? card : null)
    accept.disabled=false
    accept.onclick=async()=>{
      accept.disabled=$('review-cancel').disabled=busy=true
        $('archive-note').disabled=$('draft-note').disabled=true
      try {
        const answer=stop ? await api.plugin.request('board.action',{id:card.id,version:card.version,action:'stop',stopToken:card.stopToken}) :
          await api.plugin.request('board.remove',{items:cards.map(({id,version})=>({id,version})),note:$('archive-note').value})
        $('review').close()
        if (!stop) toggleSelection(false)
        await load(stop)
        toast(stop?message(answer.message):fmt(t('업무 {0}개를 보관함으로 옮겼어요.'),answer.removed))
      } catch(e) {
        $('review-error').textContent=message(e.message) || t('세션 상태를 확인해 주세요.')
        await load(true)
        } finally {
          busy=false
          $('review-cancel').disabled=false
          if (!stop && $('review').open) {
            accept.disabled=$('archive-note').disabled=false
            $('draft-note').disabled=!!$('archive-note').value.trim()
          }
        }
    }
    $('review').showModal()
  }
  function stopButton(c) {
    const b=button(t('중단'),'stop',t('현재 작업 중단'),()=>confirmOperation([c],true),'stop-turn')
    b.disabled=!c.stopToken
    if (b.disabled) b.title=t('현재 작업을 확인할 수 없어요. 세션으로 이동해서 중단해 주세요.')
    return b
  }
  function pinButton(c) {
    const b=button('','pin',c.pinned?t('고정 해제'):t('상단에 고정'),()=>act(c,c.pinned?'unpin':'pin'),'pin')
    b.setAttribute('aria-pressed',String(!!c.pinned))
    return b
  }
  $('review-cancel').onclick=()=>$('review').close()
  $('review').oncancel=e=>{if (busy)e.preventDefault()}
  $('select-mode').onclick=()=>toggleSelection(!selecting)
  $('exit-select').onclick=()=>toggleSelection(false)
  $('all-cards').onchange=()=>{
    for (const c of currentChoices()) {
      if ($('all-cards').checked) checked.set(c.id,c.version)
      else checked.delete(c.id)
    }
    countSelected()
  }
  $('delete-cards').onclick=()=>confirmOperation(allRows().filter(c=>checked.get(c.id)===c.version))
  narrow.addEventListener('change',countSelected)
  const management = window.createManagement({ $, api, el, icon, toast, load, sessionInfo, revealGroup(id) {
    const row = rows.find(c=>c.id===id)
    if (!row) return
    expanded.add(id)
    render()
    goTo(row.lane)
    board.querySelector('[data-id="'+id+'"]')?.scrollIntoView({block:'nearest'})
  } })
  function hideToast() {
    clearTimeout(toastTimer)
    $('toast').hidden=true
  }
  function toast(text,level='status') {
    const box=$('toast')
    clearTimeout(toastTimer)
    box.dataset.level=level
    box.setAttribute('role',level==='error'?'alert':'status')
    if (level==='info' || level==='error') {
      const copy=el('div','toast-copy')
      copy.append(el('strong','',level==='error'?t('오류'):t('안내')),el('span','',text))
      box.replaceChildren(icon(level),copy)
    } else box.textContent=text
    box.hidden=false
    toastTimer=setTimeout(hideToast,level==='error'?5500:3800)
  }
  function relative(at) {
    const seconds = Math.max(0, (Date.now() - at) / 1000)
    if (seconds < 60) return t('방금')
    if (seconds < 3600) return new Intl.RelativeTimeFormat(document.documentElement.lang,{style:'short'}).format(-Math.floor(seconds/60),'minute')
    if (seconds < 86400) return new Intl.RelativeTimeFormat(document.documentElement.lang,{style:'short'}).format(-Math.floor(seconds/3600),'hour')
    return new Intl.RelativeTimeFormat(document.documentElement.lang,{style:'short'}).format(-Math.floor(seconds/86400),'day')
  }
  function updateTimes() {
    for (const t of board.querySelectorAll('time')) t.textContent = relative(Number(t.dataset.time))
  }
  function resetQuery() { $('search').value = ''; $('project').value = ''; filteredCollapsed.clear() }
  function listHeading(id,name,count,glyph,stack) {
    const folded=foldSet()
    const toggle=el('button','lane-toggle')
    toggle.type='button'
    toggle.setAttribute('aria-controls',stack.id)
    toggle.append(icon(glyph),el('span','',name),el('span','count',count),icon('chevron'))
    function update() {
      const closed=folded.has(id)
      stack.hidden=closed
      toggle.setAttribute('aria-expanded',String(!closed))
      toggle.title=closed?t('펼치기'):t('접기')
      toggle.setAttribute('aria-label',name+' ('+count+') · '+toggle.title)
    }
    toggle.onclick=()=>{
      if (folded.has(id)) folded.delete(id)
      else {
        folded.add(id)
        for (const box of stack.querySelectorAll('.card-check')) checked.delete(box.value)
      }
      update()
      countSelected()
      if (folded===collapsed) {
        foldsChanged=true
        api.storage?.set(foldKey,[...collapsed].join(',')).catch(()=>toast(t('접기 설정을 저장하지 못했어요.'),'error'))
      }
    }
    update()
    return toggle
  }
  function goTo(lane) {
    active = lane
    const section = $('lane-' + lane)
    if (section) {
      if (mode === 'list') {
        section.querySelector('.lane-toggle[aria-expanded=false]')?.click()
        board.scrollTop = section.offsetTop - board.firstElementChild.offsetTop
      }
    }
    showTab()
  }
  function showTab() {
    for (const b of $('tabs').children) b.classList.toggle('active', b.dataset.lane === active)
    for (const lane of board.querySelectorAll('.lane')) lane.classList.toggle('selected',lane.dataset.lane === active)
    countSelected()
  }
  async function act(card, action) {
    if (busy) return
    busy = true
    if (action==='open') hideToast()
    try {
      const answer = await api.plugin.request('board.action',{ id:card.id, version:card.version, action })
      if (['hold','unhold','complete','reopen'].includes(action)) menuId=null
      if (answer.message) toast(message(answer.message),answer.level)
      if (action !== 'open') await load()
    } catch (e) { toast(message(e.message) || t('요청을 처리하지 못했어요.'),'error') }
    finally { busy = false }
  }
  const brands=new Map([
    ['codex','openai'], ['openaicodex','openai'], ['openai','openai'],
    ['claude','claude'], ['claudecode','claude'], ['anthropic','anthropic'],
    ['gemini','googlegemini'], ['geminicli','googlegemini'], ['googlegemini','googlegemini'],
    ['antigravity','google'], ['googleantigravity','google'], ['google','google'],
    ['copilot','githubcopilot'], ['githubcopilot','githubcopilot'], ['copilotcli','githubcopilot'],
    ['cursor','cursor'], ['cursoragent','cursor'], ['opencode','opencode'], ['ollama','ollama'],
    ['qwen','qwen'], ['qwencode','qwen'], ['windsurf','windsurf']
  ])
  function provider(agent) {
    const key=brands.get(agent.toLowerCase().replace(/[\s_-]/g,''))
    const path=key && window.sessionBrandPaths?.[key]
    const mark=el('span','provider truncate')
    mark.title=agent
    if (!path) {
      mark.textContent=agent
      return mark
    }
    mark.dataset.brand=key
    mark.setAttribute('role','img')
    mark.setAttribute('aria-label',agent)
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
    const shape=document.createElementNS(svg.namespaceURI,'path')
    svg.setAttribute('viewBox','0 0 24 24')
    svg.setAttribute('fill','currentColor')
    svg.setAttribute('aria-hidden','true')
    shape.setAttribute('d',path)
    svg.append(shape)
    mark.append(svg)
    return mark
  }
  function remoteMark(c) {
    const mark=el('span','remote-mark'+(c.offline?' offline':''))
    mark.title=(c.offline?t('원격 서버 연결 끊김'):t('원격 세션'))+' · '+c.remote
    mark.setAttribute('role','img')
    mark.setAttribute('aria-label',mark.title)
    mark.append(icon(c.offline?'offline':'cloud'))
    return mark
  }
  function sessionInfo(c,variant='card') {
    const info=el('div','session-info')
    if (variant==='choice' && c.remote) info.append(remoteMark(c))
    const sessionId=c.remoteSessionId||c.id
    const kind=c.kind==='terminal'?t('터미널'):c.kind==='chat'?t('채팅'):''
    const label=[c.bot?t('봇'):'',c.agent,c.model || t('모델 미확인'),c.effort].filter(Boolean).join(' · ')
    const location=[c.project,c.workspace].filter(Boolean).join(' / ')
    info.title=[label,location,c.label,(kind?kind+' ':'')+t('세션 ID')+' '+sessionId].filter(Boolean).join('\n')
    if (c.bot) info.append(el('span','bot-tag',t('봇')))
    if (c.agent) info.append(provider(c.agent))
    info.append(el('span','model truncate',c.model || t('모델 미확인')))
    if (c.effort) {
      const effort=el('span','effort truncate',c.effort)
      effort.title=t('추론 강도')+' '+c.effort
      info.append(effort)
    }
    if (variant==='mini' && (c.project || c.workspace)) {
      const project=el('span','mini-project truncate',c.project || c.workspace)
      project.title=location
      info.append(project)
    } else if (variant==='card' && kind) {
      const type=el('span','session-type')
      type.append(icon(c.kind))
      type.title=kind+' '+t('세션 ID')+' '+sessionId
      type.setAttribute('aria-label',type.title)
      info.append(type)
    }
    return info
  }
  function editableSummary(link,c,child=false) {
    const line=el('div','summary-line')
    line.append(link)
    if (!selecting) line.append(button('','edit',child?t('하위 업무 수정'):t('업무 수정'),()=>edit(c),'edit-summary'))
    return line
  }
  // Cards group sessions. Only the lane background changes their filing state.
  const detachDrop=$('detach-drop')
  let highlighted,tabTimer
  const canChangeLane=c=>!c.outsideParent && !c.outsideChildren && c.lane!=='working' && !c.running && !c.busy
  function markTarget(target) {
    if (highlighted===target?.node) return
    highlighted?.classList.remove('link-target','drop','detach-target')
    highlighted=target?.node
    if (highlighted) highlighted.classList.add(target.type==='group'?'link-target':target.type==='detach'?'detach-target':'drop')
  }
  function endDrag() {
    clearTimeout(tabTimer)
    $('tabs').querySelector('.drag-hover')?.classList.remove('drag-hover')
    markTarget(null)
    drag?.node.classList.remove('drag-source')
    drag=null
    detachDrop.hidden=true
  }
  function draggable(node,card,parent=null) {
    node.draggable=!selecting && !card.outsideParent && !card.outsideChildren &&
      (!!parent || canChangeLane(card) || (card.canOpen && !card.children?.length))
    node.ondragstart=e=>{
      e.stopPropagation()
      if (!node.draggable || busy) {e.preventDefault();return}
      drag={node,card,parent}
      e.dataTransfer.setData('text/plain',card.id)
      e.dataTransfer.effectAllowed='move'
      detachDrop.hidden=!parent
      node.classList.add('drag-source')
    }
    node.ondragend=endDrag
  }
  function destination(el) {
    if (!drag) return null
    const {card,parent}=drag
    const node=el.closest('.card')
    if (node) {
      const target=rows.find(c=>c.id===node.dataset.id)
      if (!target?.canOpen || target.outsideParent || !card.canOpen || card.children?.length ||
          target.id===card.id || target.id===parent?.id || el.closest('.child')) return null
      return {type:'group',node,target}
    }
    if (parent) return {type:'detach',node:detachDrop,target:parent}
    const lane=el.closest('.lane')
    if (!lane || !canChangeLane(card)) return null
    const next=lane.dataset.lane
    if (next==='held' && card.lane==='waiting') return {type:'hold',node:lane}
    if (next==='waiting' && card.lane==='held') return {type:'unhold',node:lane}
    if (next==='complete' && ['waiting','held'].includes(card.lane)) return {type:'complete',node:lane}
    if (next==='waiting' && card.lane==='complete') return {type:'reopen',node:lane}
    return null
  }
  async function moveCard({card,parent},{target,type}) {
    if (busy) return
    const detach=type==='detach'
    busy=true
    try {
      await api.plugin.request('board.group',{
        parent:target.id,add:detach?[]:[card.id],remove:detach?[card.id]:[],
        expected:{[card.id]:parent?.id ?? null},
        move:{version:card.version,parentVersion:target.version,from:parent?.id ?? null}
      })
      if (!detach) expanded.add(target.id)
      await load()
      const id=detach?card.id:target.id
      const row=rows.find(c=>c.id===id)
      if (row && $('lane-'+row.lane)) goTo(row.lane)
      board.querySelector('[data-id="'+id+'"]')?.scrollIntoView({block:'nearest'})
      toast(detach?t('독립 카드로 분리했어요.'):t('하위 세션으로 연결했어요.'))
    } catch(e) {toast(message(e.message) || t('연결을 바꾸지 못했어요.'),'error');await load(true)}
    finally {busy=false}
  }
  for (const area of [board,detachDrop]) {
    area.ondragover=e=>{
      const target=destination(e.target)
      markTarget(target)
      if (target) {e.preventDefault();e.dataTransfer.dropEffect='move'}
    }
    area.ondragleave=e=>{if (!area.contains(e.relatedTarget)) markTarget(null)}
    area.ondrop=e=>{
      const target=destination(e.target), source=drag
      if (!source) return
      e.preventDefault()
      endDrag()
      if (!target) return
      if (target.target) moveCard(source,target)
      else act(source.card,target.type)
    }
  }
  function projectTile(c,icons=projectIcons) {
    const name=c.project || c.workspace || t('로컬 세션')
    const tile=el('i','tile')
    const first=Array.from(name)[0].toUpperCase()
    const hue=[...name].reduce((n,ch)=>n+ch.codePointAt(0),0)%5
    tile.style.setProperty('--hue',['var(--purple)','var(--green)','var(--amber)','var(--blue)','var(--red)'][hue])
    tile.title=[c.project,c.workspace].filter(Boolean).join(' / ') || name
    tile.setAttribute('aria-hidden','true')
    const art=icons[c.repoId]
    if (typeof art?.src==='string' && /^data:image\/(png|jpeg|webp|gif|avif);base64,/i.test(art.src)) {
      const picture=el('img','project-picture')
      picture.alt=''
      picture.draggable=false
      picture.onerror=()=>{ tile.textContent=first }
      tile.append(picture)
      picture.src=art.src
    } else if (Array.isArray(art?.nodes)) {
      const svg=outlineIcon()
      for (const [shape,attrs] of art.nodes) {
        if (!['path','rect','circle','line','ellipse','polyline'].includes(shape)) continue
        const part=document.createElementNS(svg.namespaceURI,shape)
        for (const [attr,value] of Object.entries(attrs)) {
          if (/^(?:d|[xy][12]?|width|height|r[xy]?|c[xy]|points|fill)$/.test(attr)) part.setAttribute(attr,value)
        }
        svg.append(part)
      }
      if (svg.childElementCount) tile.append(svg)
      else tile.textContent=first
    } else tile.textContent=art?.text || first
    return tile
  }
  function childrenOf(c, reveal) {
    const group = el('details','children')
    const summary = el('summary')
    const running = c.children.filter(child=>child.busy || child.status==='working').length
    const needs = c.children.filter(child=>['blocked','waiting','failed'].includes(child.status)).length
    summary.append(el('span','',t('하위 세션')+' '+c.children.length))
    if (running) summary.append(el('span','active-count',t('진행')+' '+running))
    if (needs) summary.append(el('span','attention-count',t('확인')+' '+needs))
    group.open = selecting || expanded.has(c.id) || reveal
    group.ontoggle = () => {
      if (selecting || reveal || !group.isConnected) return
      if (group.open) expanded.add(c.id)
      else expanded.delete(c.id)
    }
    group.append(summary)
    for (const child of c.children) {
      const row = el('div','child '+child.lane)
      row.dataset.child = child.id
      draggable(row,child,c)
      const link = button(child.title,'jump',child.title,()=>act(child,'open'),'child-link')
      if (projectIcons[child.repoId]) link.firstElementChild.replaceWith(projectTile(child))
      link.disabled = !child.canOpen && !child.canOpenWorkspace
      const meta = sessionInfo(child,'mini')
      meta.prepend(el('span','child-state',message(child.reason)))
      const tools=el('div','child-actions')
      if (selecting) tools.append(checkbox(child))
      else {
        tools.append(timeline.button(child),pinButton(child))
        if (!child.remote && child.kind==='terminal' && (child.mainStatus || child.status)==='working') tools.append(stopButton(child))
        tools.append(button('','archive',t('보드에서 제거'),()=>confirmOperation([child]),'remove'))
      }
      if (child.remote) tools.append(remoteMark(child))
      if (selecting) { link.disabled=false; link.onclick=()=>tools.querySelector('input').click() }
      row.append(editableSummary(link,child,true),tools,meta)
      group.append(row)
    }
    return group
  }
  function makeCard(c, reveal) {
    const article = el('article','card')
    if (c.remote) article.append(remoteMark(c))
    article.dataset.id = c.id
    article.dataset.dropLabel=t('여기에 놓아 하위 세션으로 연결')
    article.dataset.status=c.lane==='waiting'?c.status:c.lane
    draggable(article,c)
    const meta = el('div','metadata')
    const project = el('div','project')
    const name = c.project || c.workspace || t('로컬 세션')
    const tile=projectTile(c)
    project.title=tile.title
    project.append(tile,el('span','project-name truncate',name))
    if (c.workspace && c.workspace!==name) project.append(el('span','workspace truncate',c.workspace))
    const time = el('time','',relative(c.time))
    time.dataset.time = c.time
    time.title = new Date(c.time).toLocaleString(document.documentElement.lang)
    if (selecting) meta.append(checkbox(c))
    meta.append(project,selecting?time:timeline.button(c,time))
    if (!selecting) meta.append(pinButton(c),button('','archive',t('보드에서 제거'),()=>confirmOperation([c]),'remove'))
    const open = () => act(c,'open')
    const title = button(c.title,null,c.title,open,'card-title')
    title.disabled = !c.canOpen && !c.canOpenWorkspace
    if (selecting) { title.disabled=false; title.onclick=()=>meta.querySelector('input').click() }
    const heading=editableSummary(title,c)
    const info=sessionInfo(c,compact?'mini':'card')
    const foot = el('div','card-foot')
    const tone = ['complete','held'].includes(c.lane) ? '' : c.status === 'failed' ? ' alert' : ['missing','unknown','ambiguous'].includes(c.status) ? ' idle' : ''
    const reason = c.children?.length ? t('총괄')+' · '+message(c.reason) : message(c.reason)
    const completed=c.report==='pending'?t('완료 보고 중'):t('완료')
    const badge = el('span','badge'+tone,c.lane === 'complete' ? completed : c.lane==='held' ? t('보류') : reason)
    badge.title = t('이 세션')+' · '+message(c.reason)
    const actions = el('div','actions')
    if (c.outsideParent || c.outsideChildren)
      actions.append(button('','layers',t('전체 업무에서 그룹 보기'),()=>profiles.switchTo(''),'all-group'))
    if (!c.outsideParent) actions.append(button(t('하위'), 'group',t('하위 세션 관리'),() => management.open(c),'manage-group'))
    if (!c.remote && c.kind==='terminal' && (c.mainStatus || c.status)==='working') actions.append(stopButton(c))
    if (c.lane === 'complete' && !c.outsideParent && !c.outsideChildren) actions.append(button(t('다시 열기'),'undo',t('완료 취소'),() => act(c,'reopen')))
    else if (canChangeLane(c)) {
      if (c.lane==='held') actions.append(button(t('보류 해제'),'undo',t('보류 해제'),()=>act(c,'unhold'),'unhold'))
      else actions.append(button(t('보류'),'hold',t('업무 보류'),()=>act(c,'hold'),'hold'))
      actions.append(button(t('완료'),'check',t('업무 완료'),() => act(c,'complete'),'finish'))
    }
    const jump = button(t('이동'),c.canOpenWorkspace?'folder':'jump',c.canOpenWorkspace?
      [t('이동'),c.workspace || c.project].filter(Boolean).join(' · '):t('세션으로 이동'),open,'jump')
    jump.disabled = !c.canOpen && !c.canOpenWorkspace
    actions.append(jump)
    if (compact) {
      const line=el('div','compact-head')
      if (selecting) {
        const box=meta.querySelector('input')
        line.append(box)
        title.onclick=()=>box.click()
      }
      line.append(tile,heading)
      const summary=el('div','compact-info')
      summary.title=info.title
      summary.append(badge,info,selecting?time:meta.querySelector('.history-button'))
      if (!selecting) {
        const more=button('','more',t('업무 메뉴'),()=>{
          const previous=board.querySelector('.compact-open')
          if (previous && previous!==article) {
            previous.classList.remove('compact-open')
            previous.querySelector('.more').setAttribute('aria-expanded','false')
          }
          const open=article.classList.toggle('compact-open')
          menuId=open?c.id:null
          more.setAttribute('aria-expanded',String(open))
        },'more')
        more.setAttribute('aria-expanded',String(menuId===c.id))
        article.classList.toggle('compact-open',menuId===c.id)
        const quick=el('div','quick')
        const pin=meta.querySelector('.pin')
        if (c.pinned) quick.append(pin)
        else actions.prepend(pin)
        for (const item of [...actions.children]) {
          if (!item.matches('.manage-group,.pin,.hold')) quick.append(item)
        }
        quick.append(more)
        line.append(quick)
        actions.prepend(meta.querySelector('.remove'))
        const location=el('span','compact-location truncate',project.title)
        location.title=info.title
        foot.append(location,actions)
      }
      article.append(line,summary)
      if (c.children?.length) article.append(childrenOf(c,reveal))
      if (!selecting) article.append(foot)
      return article
    }
    foot.append(badge,actions)
    article.append(meta,heading,info)
    if (c.children?.length) article.append(childrenOf(c,reveal))
    article.append(foot)
    return article
  }
  let cardNodes=new Map(), iconSet=''
  function render() {
    const reusable=cardNodes
    cardNodes=new Map()
    const query = $('search').value.toLowerCase().trim()
    const project = $('project').value
    const matches = c => (!project || project === c.project) &&
      [c.title,c.agent,c.model,c.effort,c.project,c.label,c.workspace,c.id].join(' ').toLowerCase().includes(query)
    const shown = rows.filter(c => matches(c) || c.children?.some(matches))
    pickable=shown.flatMap(c=>[c,...(c.children||[])].filter(matches).map(card=>({card,lane:c.lane})))
    const versions=new Map(allRows().map(c=>[c.id,c.version]))
    for (const [id,v] of checked) if (versions.get(id)!==v) checked.delete(id)
    $('tabs').hidden=mode!=='kanban'||!shown.length
    $('total').textContent = shown.length === rows.length ? rows.length : shown.length + '/' + rows.length
    const pos = [...board.querySelectorAll('.stack')].map(e => e.scrollTop)
    const top = board.scrollTop
    board.replaceChildren()
    $('tabs').replaceChildren()
    if (!shown.length) {
      const blank = el('div','blank')
      const glyph = el('i')
      if (!rows.length && profiles.empty()) {
        glyph.append(icon('layers'))
        const connect=button(t('프로젝트 연결'),'plus',t('프로젝트 연결'),()=>profiles.open(),'primary')
        connect.id='connect-projects'
        blank.append(glyph,el('h2','',t('연결된 프로젝트가 없어요')),el('p','',t('이 프로필에 표시할 프로젝트를 선택하세요.')),connect)
        board.append(blank)
        countSelected()
        return
      }
      glyph.append(icon(rows.length ? 'search' : 'kanban'))
      blank.append(glyph,el('h2','',rows.length ? t('검색 결과가 없어요') : t('첫 업무를 등록해 보세요')),
        el('p','',rows.length ? t('다른 검색어나 프로젝트를 선택해 주세요.') : t('열려 있는 세션을 고르거나 세션에서 $task-tracker로 업무를 한 줄 등록하세요.')))
      blank.append(rows.length ? button(t('필터 초기화'),null,t('필터 초기화'),()=>{resetQuery();render()}) : button(t('세션 선택'),'plus',t('세션 선택'),()=>edit(null),'primary'))
      board.append(blank)
      countSelected()
      return
    }
    lanes.forEach(([id,sourceName,glyph,sourceEmpty],i) => {
      const name=t(sourceName), empty=t(sourceEmpty)
      const cards = shown.filter(c => c.lane === id)
      if (mode==='list' && compact && !cards.length) return
      const tab = button(name + ' ' + cards.length,null,name+' · '+t('해당 열로 이동'),()=>goTo(id),id)
      tab.dataset.lane = id
      tab.ondragenter=()=>{
        if (!drag || active===id || tab.classList.contains('drag-hover')) return
        clearTimeout(tabTimer)
        tab.classList.add('drag-hover')
        tabTimer=setTimeout(()=>{
          tab.classList.remove('drag-hover')
          if (drag) goTo(id)
        },320)
      }
      tab.ondragleave=e=>{
        if (!tab.contains(e.relatedTarget) && tab.classList.contains('drag-hover')) {
          tab.classList.remove('drag-hover')
          clearTimeout(tabTimer)
        }
      }
      $('tabs').append(tab)
      const lane = el('section','lane '+id)
      lane.dataset.lane = id
      lane.id = 'lane-' + id
      lane.setAttribute('aria-label',name)
      const heading = el('h2','lane-title')
      const stack = el('div','stack')
      stack.id='stack-'+id
      if (mode==='list') heading.append(listHeading(id,name,cards.length,glyph,stack))
      else heading.append(icon(glyph),el('span','',name),el('span','count',cards.length))
      for (const card of cards) {
        const reveal=Boolean((query || project) && card.children?.some(matches))
        if (selecting) {stack.append(makeCard(card,reveal));continue}
        const key=JSON.stringify([card,compact,mode,reveal,expanded.has(card.id),window.boardI18n.code])
        const old=reusable.get(card.id)
        const entry=old?.key===key && old.node.classList.contains('compact-open')===(menuId===card.id)
          ? old : {key,node:makeCard(card,reveal)}
        cardNodes.set(card.id,entry)
        stack.append(entry.node)
      }
      if (!cards.length) stack.append(el('p','empty',empty))
      lane.append(heading,stack)
      board.append(lane)
    })
    board.querySelectorAll('.stack').forEach((stack,i)=>{if(pos[i]) stack.scrollTop=pos[i]})
    if (mode === 'kanban') goTo(active)
    else { board.scrollTop = top; showTab() }
  }

  async function load(force = false) {
    if (loading) { again = true; forceAgain ||= force; return }
    loading = true
    $('refresh').disabled = true
    $('retry-sync').disabled = force
    try {
      const catalog=management.catalogTicket()
      const result = await api.plugin.request('board.view',{ force, background:true, catalog:catalog!==null, knownLanguage:window.boardI18n.code || '' })
      if (result.locale && install(result.locale)) {
        signature=''
        $('compact').title=compact?t('컴팩트 표시 끄기'):t('컴팩트 표시 켜기')
      }
      if (profiles.update(result.profiles)) {
        timeline.close()
        records.close()
        resetQuery()
        checked.clear()
        selecting=false
        menuId=null
        expanded.clear()
        signature=''
        if (drag) endDrag()
        board.scrollTop=0
        if (!busy && $('review').open) $('review').close()
        if (manager.open && !$('dismiss').disabled) manager.close()
      }
      management.refreshCatalog(catalog,result)
      records.update(result)
      timeline.update(result)
      $('warning-text').textContent = message(result.warning)
      $('warning').hidden = !result.warning
      $('sync').classList.toggle('warn',!!result.warning)
      $('sync').textContent = window.__sample ? t('미리보기 · 예시 데이터') : result.warning ? t('상태 확인 필요') : t('자동 동기화')
      const icons=JSON.stringify(result.projectIcons || {})
      const sig = JSON.stringify([result.cards,result.profiles])
      if ((signature !== sig || iconSet!==icons) && !drag) {
        if (iconSet!==icons) {cardNodes.clear();iconSet=icons}
        const initial = !signature || !rows.length
        signature = sig
        rows = result.cards
        projectIcons=result.projectIcons || {}
        const projects = [...new Set(rows.flatMap(c=>[c,...c.children||[]]).map(c=>c.project).filter(Boolean))].sort()
        const select = $('project'), saved = select.value
        select.replaceChildren(new Option(t('전체 프로젝트'),''),...projects.map(p=>new Option(p,p)))
        if (projects.includes(saved)) select.value = saved
        if (initial || !rows.some(c=>c.lane===active)) active = lanes.find(([id]) => rows.some(c=>c.lane===id))?.[0] || 'waiting'
        render()
      }
    } catch (e) {
      $('warning').hidden = false
      $('warning-text').textContent = message(e.message) || t('보드를 불러오지 못했습니다.')
      $('sync').textContent = t('연결 확인 필요')
      $('sync').classList.add('warn')
      if (!signature) board.replaceChildren()
    } finally {
      $('refresh').disabled = false
      $('retry-sync').disabled = false
      loading = false
      if (again) { const f = forceAgain; again = forceAgain = false; load(f) }
    }
  }

  function edit(c,restore=false) {
    editing = c
    if (!restore) $('title').value = c?.title || ''
    $('save').textContent = c ? t('저장') : t('등록')
    $('save').disabled = !c
    $('hint').textContent = c ? t('이 세션의 업무 설명만 변경합니다.') : t('열려 있는 세션을 확인하고 있어요.')
    management.manual(!!c,restore)
    if (c) $('title').focus()
  }
  form.onsubmit = async e => {
    e.preventDefault()
    if ($('save').disabled || !editing && !$('session').value) return
    const title = $('title').value.trim()
    if (!title) return $('title').focus()
    $('save').disabled = true
    $('bulk').disabled=true
    $('dismiss').disabled=true
    try {
      const id = editing?.id || $('session').value
      if (editing) await api.plugin.request('board.action',{ id,version:editing.version, action:'edit',title })
      else await api.plugin.request('board.register',{ id,title })
      manager.close()
      resetQuery()
      await load()
      render()
      const row = rows.find(r => r.id === id || r.children?.some(child=>child.id===id))
      if (row) goTo(row.lane)
      toast(editing ? t('업무를 수정했어요.') : t('업무를 등록했어요.'))
    } catch(error) { $('hint').textContent = message(error.message) }
    finally { $('save').disabled = false; $('bulk').disabled=false; $('dismiss').disabled=false }
  }
  function view(next, dense=compact, remember=true) {
    if (!modes.includes(next)) return
    const layoutChanged=mode!==next
    mode = next
    compact=dense
    menuId=null
    board.classList.toggle('list',mode==='list')
    board.classList.toggle('compact',compact)
    document.body.classList.toggle('dense',compact)
    $('compact').setAttribute('aria-pressed',String(compact))
    $('compact').title=compact?t('컴팩트 표시 끄기'):t('컴팩트 표시 켜기')
    for (const id of modes) $(id).setAttribute('aria-pressed',String(mode===id))
    if (remember) {
      modeChanged=true
      api.storage?.set(modeKey,compact ? mode+'-compact' : mode).catch(()=>toast(t('보기 설정을 저장하지 못했어요.'),'error'))
    }
    render()
    if (layoutChanged) board.scrollTop=0
    if (layoutChanged && mode==='kanban' && !$('lane-'+active)?.querySelector('.card')) {
      const first=board.querySelector('.card')?.closest('.lane')
      if (first) goTo(first.dataset.lane)
    }
  }
  $('add').onclick = () => edit(null)
  $('single').onclick=()=>{ if (form.hidden) edit(null,true) }
  manager.addEventListener('close',()=>form.reset())
  function filter() {
    filteredCollapsed.clear()
    render()
    if (mode === 'kanban' && !$('lane-'+active)?.querySelector('.card')) {
      const first = board.querySelector('.card')?.closest('.lane')
      if (first) goTo(first.dataset.lane)
    }
  }
  $('search').oninput = filter
  $('project').onchange = filter
  $('refresh').onclick = $('retry-sync').onclick = () => load(true)
  for (const id of modes) $(id).onclick=()=>view(id)
  $('compact').onclick=()=>view(mode,!compact)
  document.addEventListener('keydown',e => {
    if (e.key==='Escape' && selecting && !document.querySelector('dialog[open]')) toggleSelection(false)
    if (e.key==='Escape' && !document.querySelector('dialog[open]')) board.querySelector('.compact-open .more')?.click()
    if (e.key === '/' && !document.querySelector('dialog[open]') && !e.ctrlKey && !e.metaKey && e.target !== $('search')) {
      e.preventDefault()
      $('search').focus()
    }
  })
  if (!api?.plugin) {
    $('sync').textContent = t('오르카에서 열어 주세요')
    board.replaceChildren()
    return
  }
  api.plugin.on('board.changed', () => { clearTimeout(timer); timer = setTimeout(() => load(),120) })
  setInterval(updateTimes,30000)
  let cycle=0
  setInterval(() => {
    const watching=allRows().some(c=>c.report==='pending' || c.internalRunning || c.internalNeeds || c.backgroundRunning || c.backgroundUnknown || (c.mainStatus==='done' && c.status==='working'))
    if (!document.hidden && (++cycle%3===0 || watching)) load()
  },5000)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load() })
  const initial = load()
  window.setupBoard({$,api,load,initial})
  api.storage?.get(foldKey).then(saved=>{
    if (foldsChanged || typeof saved!=='string') return
    const ids=saved.split(',')
    for (const [id] of lanes) if (ids.includes(id)) collapsed.add(id)
    if (mode==='list' && collapsed.size) render()
  }).catch(()=>{})
  api.storage?.get(modeKey).then(saved=>{
    if (modeChanged || typeof saved!=='string') return
    // The original standalone compact view always used the list layout.
    if (saved==='compact') saved='list-compact'
    view(saved.replace(/-compact$/,''),saved.endsWith('-compact'),false)
  }).catch(()=>{})
  if (api.document) {
    Promise.race([initial,new Promise(resolve => setTimeout(resolve,3000))])
      .then(() => api.document.session())
      .catch(() => toast(t('편집기 연결을 확인해 주세요.'),'error'))
  }
})()
