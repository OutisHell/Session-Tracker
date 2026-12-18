'use strict'
window.createRecords=function({$,api,el,button,load,timeline,act,remoteMark}) {
  const {t,fmt,message}=window.boardI18n
  const dlg=$('records-dialog'), project=$('record-project'), period=$('record-period'), task=$('record-task')
  const feed=$('archive-feed'), answer=$('answers'), question=$('record-question'), issue=$('records-error')
  const preset=[...$('record-presets').querySelectorAll('button')]
  const request=(key,data={})=>api.plugin.request('board.'+key,data,{timeoutMs:105000})
  const stamp=a=>({profile:a.profile,revision:a.revision})
  const ref=r=>({id:r.id,version:r.version})
  const date=at=>new Date(at).toLocaleDateString(document.documentElement.lang,{month:'short',day:'numeric',year:'numeric'})
  let catalog, archived=false, ticket=0, previous, noteTicket=0, pending=false
  function close() {
    ticket++
    if ($('purge-dialog').open) $('purge-dialog').close()
    if (dlg.open) dlg.close()
    previous=null
    catalog=null
    answer.replaceChildren()
    feed.replaceChildren()
    question.value=''
  }
  dlg.onclose=()=>{if (!dlg.open) close()}
  $('records-close').onclick=close
  function controls(value) {
    pending=value
    for(const b of [...preset,$('ask-records'),project,period,task]) b.disabled=value
    feed.inert=value
    question.disabled=value
    $('archive-tab').disabled=$('insights-tab').disabled=value || !catalog
  }
  const scope=()=>({
    ...stamp(catalog),period:period.value,projectKey:project.value,
    ...(task.value?ref(catalog.items.find(r=>r.id===task.value)):{})
  })
  const inProject=r=>!project.value || r.projectKey===project.value
  function options() {
    const rows=catalog.items.filter(inProject)
    task.replaceChildren(new Option(t('전체 업무'),''),...rows.map(r=>new Option((r.archived?'▣ ':'')+r.title,r.id)))
  }
  function counters(stats) {
    const fields=[[t('업무'),stats.tasks],[t('완료 기록'),stats.completed],[t('보관 중'),stats.archived]]
    $('record-stats').replaceChildren(...fields.map(([title,n])=>{
      const box=el('div','stat')
      box.append(el('span','',title),el('strong','',n))
      return box
    }))
  }
  async function reset() {
    const current=++ticket
    previous=null
    question.value=''
    issue.textContent=''
    answer.replaceChildren()
    $('record-stats').replaceChildren()
    controls(false)
    if (archived) return drawArchive()
    try {
      const {stats}=await request('insights',{...scope(),kind:'stats'})
      if (current!==ticket) return
      counters(stats)
      if (!answer.childElementCount) answer.append(el('p','records-empty',stats.tasks?
        t('요약을 선택하거나 아래에 질문을 입력하세요.'):t('이 기간에 기록이 없어요.')))
    } catch(e) { if (current===ticket) issue.textContent=message(e.message) }
  }
  function switchTab(value) {
    archived=value
    $('archive-tab').setAttribute('aria-pressed',String(value))
    $('insights-tab').setAttribute('aria-pressed',String(!value))
    $('insights-area').hidden=period.hidden=task.hidden=value
    $('archive-search').hidden=feed.hidden=!value
    $('record-filters').classList.toggle('archive-filters',value)
    reset()
  }
  async function refresh() {
    const current=++ticket
    controls(true)
    try {
      const result=await request('records')
      if (current!==ticket || !dlg.open) return
      catalog=result
      $('records-profile').textContent=$('profile').selectedOptions[0]?.textContent||t('전체 업무')
      $('archive-count').textContent=catalog.items.filter(r=>r.archived).length
      const projects=new Map()
      for (const row of catalog.items) if(row.projectKey)
        projects.set(row.projectKey,(row.project||row.workspace||t('로컬 프로젝트'))+(row.remote?' · ☁ '+row.remote:''))
      const selected=project.value
      project.replaceChildren(new Option(t('전체 프로젝트'),''),...[...projects].map(([k,v])=>new Option(v,k)))
      if(projects.has(selected)) project.value=selected
      options()
      switchTab(archived)
    } catch(e) {if (current===ticket) issue.textContent=message(e.message)}
  }
  $('records').onclick=()=>{
    archived=false
    project.replaceChildren()
    task.replaceChildren()
    $('archive-search').value=issue.textContent=''
    $('record-stats').replaceChildren()
    $('archive-count').textContent=''
    $('records-profile').textContent=''
    dlg.showModal()
    refresh()
  }
  $('insights-tab').onclick=()=>switchTab(false)
  $('archive-tab').onclick=()=>switchTab(true)
  project.onchange=()=>{options();reset()}
  period.onchange=task.onchange=reset
  $('archive-search').oninput=drawArchive
  async function change(row,action) {
    if(pending) return
    controls(true)
    const current=++ticket
    try {
      await request('archive',{...ref(row),action,confirm:action==='purge'})
      await load()
      if (current===ticket && dlg.open) await refresh()
    } catch(e) {if(current===ticket) {controls(false);issue.textContent=message(e.message)}}
  }
  function confirmPurge(row) {
    $('purge-task').textContent=row.title
    $('purge-confirm').onclick=()=>{$('purge-dialog').close();change(row,'purge')}
    $('purge-dialog').showModal()
  }
  $('purge-cancel').onclick=()=>$('purge-dialog').close()
  function drawArchive() {
    const text=$('archive-search').value.trim().toLowerCase()
    const rows=catalog.items.filter(r=>r.archived && inProject(r) &&
      [r.title,r.project,r.workspace,r.remote].join(' ').toLowerCase().includes(text))
    feed.replaceChildren()
    if(!rows.length) feed.append(el('p','records-empty',t('보관한 업무가 없어요.')))
    for(const r of rows) {
      const card=el('div','archive-entry')
      const meta=el('div','record-meta')
      if(r.remote) meta.append(remoteMark(r))
      meta.append(el('span','truncate',[r.project,r.workspace].filter(Boolean).join(' / ')),el('time','',date(r.archivedAt)))
      const title=button(r.title,null,t('업무 이력'),()=>timeline.open(r),'inspect-record')
      const tools=el('div','archive-actions')
      tools.append(button(t('업무 이력'),'history',t('업무 이력'),()=>timeline.open(r)),
        button(t('복원'),'undo',t('보드에 복원'),()=>change(r,'restore'),'restore-record'),
        button('','trash',t('영구 삭제'),()=>confirmPurge(r),'purge-record'))
      card.append(meta,title,tools)
      feed.append(card)
    }
  }
  function showAnswer(label,result) {
    const item=el('div','answer-block')
    item.append(el('strong','question-label',label))
    const body=el('p','answer-text',result.answer||t('이 기간에 기록이 없어요.'))
    body.dir='auto'
    item.append(body)
    if(result.limited) item.append(el('p','help',t('관련성이 높은 일부 기록을 참고했어요.')))
    if(result.sources.length) {
      const sources=el('details','record-sources')
      sources.append(el('summary','',fmt(t('근거 기록 {0}개'),result.sources.length)))
      sources.open=result.sources.length<=3
      for (const row of result.sources) {
        const line=el('div','source-row')
        const title=button(row.title,'history',t('업무 이력'),()=>timeline.open(row),'source-link')
        title.prepend(el('time','',date(row.at)))
        line.append(title)
        if(row.canOpen) line.append(button('','jump',t('세션으로 이동'),()=>{close();act(row,'open')},'jump'))
        sources.append(line)
      }
      item.append(sources)
    }
    answer.append(item)
    item.scrollIntoView({block:'start'})
  }
  async function ask(kind,label) {
    if(!catalog || archived || pending || !label) return
    const current=++ticket
    controls(true)
    issue.textContent=''
    answer.querySelector('.records-empty')?.remove()
    const loading=el('p','record-loading',t('기록을 살펴보고 있어요…'))
    answer.append(loading)
    loading.scrollIntoView({block:'nearest'})
    try {
      const result=await request('insights',{...scope(),kind,question:label,previous:previous||null})
      if(current!==ticket) return
      counters(result.stats)
      showAnswer(label,result)
      previous={question:label,answer:result.answer}
      question.value=''
    } catch(e) {if(current===ticket) issue.textContent=message(e.message)}
    finally {loading.remove();if(current===ticket) controls(false)}
  }
  for (const b of preset) b.onclick=()=>ask(b.dataset.insight,b.textContent)
  $('ask-records').onclick=()=>ask('question',question.value.trim())
  question.onkeydown=e=>{
    if(e.key==='Enter' && !e.shiftKey && !e.isComposing) {e.preventDefault();$('ask-records').click()}
  }
  function prepareNote(card) {
    const n=++noteTicket
    const note=$('archive-note'), draft=$('draft-note')
    note.value=''
    $('note-field').hidden=!card
    note.disabled=draft.disabled=false
    note.oninput=()=>{draft.disabled=!!note.value.trim()}
    draft.onclick=async()=>{
      note.disabled=draft.disabled=$('review-accept').disabled=true
      $('review-error').textContent=''
      try {
        const data=await request('records')
        if (n!==noteTicket || !$('review').open) return
        const result=await request('insights',{...stamp(data),...ref(card),kind:'note',period:'all'})
        if(n===noteTicket && $('review').open) note.value=result.answer
      } catch(e) {if(n===noteTicket) $('review-error').textContent=message(e.message)}
      finally {
        if(n===noteTicket) {
          note.disabled=$('review-accept').disabled=false
          draft.disabled=!!note.value.trim()
        }
      }
    }
  }
  function update(result) {
    if (!dlg.open || !catalog) return
    if (result.profiles?.active!==catalog.profile || result.profiles?.revision!==catalog.revision) {
      timeline.close()
      close()
    }
  }
  return {prepareNote,update,close}
}
