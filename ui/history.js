'use strict'
window.createTimeline=function({$,api,el,button,load}) {
  const {t,fmt,message}=window.boardI18n
  const dialog=$('history-dialog'), feed=$('history-feed'), info=$('history-info'), retry=$('retry-report')
  const labels={
    archive:'보관함으로 이동',restore:'보드에 복원',
    registered:'업무 등록됨',assigned:'새 업무 시작',edit:'업무 설명 수정',hold:'보류',unhold:'보류 해제',
    complete:'완료',reopen:'다시 열기',resumed:'작업 재개',working:'작업 중',blocked:'승인·입력 필요',
    waiting:'답변 필요',done:'응답 종료',failed:'실패·중단',missing:'세션 미연결',unknown:'상태 미확인',ambiguous:'여러 위치에서 열림'
  }
  let current,enabled=true,ticket=0,signature=''
  function draw(entries) {
    const lang=document.documentElement.lang
    const date=new Intl.DateTimeFormat(lang,{year:'numeric',month:'short',day:'numeric'})
    const time=new Intl.DateTimeFormat(lang,{hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
    const nodes=[]
    let day=''
    for (let i=entries.length-1;i>=0;i--) {
      const item=entries[i]
      const heading=date.format(item.at)
      if (day!==heading) {
        day=heading
        nodes.push(el('h3','event-day',day))
      }
      const row=el('div','event-row')
      if (i===current.offset && current.at===item.at) row.classList.add('event-match')
      row.dataset.type=item.type
      const when=el('time','',time.format(item.at))
      when.title=new Date(item.at).toLocaleString(lang)
      when.dateTime=new Date(item.at).toISOString()
      const detail=el('div','event-detail')
      const headline=item.round && item.report?fmt(t('{0}차 완료 보고'),item.round):t(labels[item.type]||'상태 미확인')
      detail.append(el('strong','',headline))
      if (item.summary || item.title) {
        const body=el('p',item.summary?'event-summary':'event-title',item.summary||item.title)
        body.dir='auto'
        detail.append(body)
      }
      if (item.reused) detail.append(el('p','help',t('새 작업이 없어 이전 기록을 유지했어요.')))
      if (item.report==='failed') detail.append(el('p','event-error',t('완료 보고를 받지 못했어요.')))
      if (item.report==='pending') detail.append(el('p','help',t('완료 보고를 기다리고 있어요.')))
      row.append(when,detail)
      nodes.push(row)
    }
    feed.replaceChildren(...nodes)
    feed.querySelector('.event-match')?.scrollIntoView({block:'center'})
  }
  async function refresh() {
    const stamp=++ticket
    try {
      const {id,version}=current
      const result=await api.plugin.request('board.history',{id,version,archived:!!current.archived})
      if (stamp!==ticket || !dialog.open) return
      const sig=JSON.stringify([result.entries,document.documentElement.lang])
      if (signature!==sig) {draw(result.entries);signature=sig}
      info.textContent=''
      retry.hidden=!(result.report==='failed' && current.lane==='complete' && current.canOpen && enabled && !current.outsideParent && !current.outsideChildren)
    } catch(e) { if (stamp===ticket) info.textContent=message(e.message) }
  }
  function open(card) {
    current=card
    signature=''
    $('history-task').textContent=card.title
    feed.replaceChildren()
    info.textContent=''
    retry.hidden=true
    dialog.showModal()
    refresh()
  }
  function update(result) {
    enabled=result.settings?.completionReport!==false
    if (!dialog.open || current?.archived || current?.offset!=null) return
    current=result.cards.flatMap(c=>[c,...c.children||[]]).find(c=>c.id===current?.id)
    if (!current) {dialog.close();return}
    $('history-task').textContent=current.title
    refresh()
  }
  function historyButton(c,time) {
    const b=button('','history',t('업무 이력'),()=>open(c),'history-button')
    if (time) b.prepend(time)
    if (c.report) b.dataset.report=c.report
    if (c.report==='failed') b.title=t('완료 보고를 받지 못했어요.')+' · '+b.title
    return b
  }
  retry.onclick=async()=>{
    const {id,version}=current
    retry.disabled=true
    try {
      await api.plugin.request('board.action',{id,version,action:'retry-report'})
      await load()
    } catch(e) {info.textContent=message(e.message)}
    finally {retry.disabled=false}
  }
  $('history-close').onclick=()=>dialog.close()
  dialog.onclose=()=>{if (!dialog.open) {++ticket;current=null;feed.replaceChildren()}}
  return {open,button:historyButton,update,close(){if (dialog.open) dialog.close()}}
}
