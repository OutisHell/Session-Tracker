'use strict'
window.setupBoard=function({$,api,load,initial}) {
  const {t,preview}=window.boardI18n
  const dialog=$('setup'),confirm=$('setup-cleanup'),save=$('setup-save'),close=$('setup-skip')
  const install=$('setup-install'),auto=$('setup-auto'),reports=$('setup-reports'),remove=$('setup-remove')
  const issue=$('setup-error'),language=$('setup-language'),info=$('setup-info')
  const key='session-board-welcome-v1'
  const request=(action,options={})=>api.plugin.request('board.setup',{action,...options})
  const write=value=>api.plugin.request('board.settings',{value})
  const finish=()=>{api.storage?.set(key,true).catch(()=>{});dialog.close()}
  let seq=0,previewId=0,busy=false,state,prefs,translate=t,problem=''
  function warn(key){
    problem=key
    issue.textContent=translate(key)
  }
  function toggle() {
    const ready=install.checked || state.skill==='external'
    auto.disabled=!ready || state.hook==='modified' || state.skill==='modified' || state.skill==='external' && state.hook!=='external'
    reports.disabled=!ready
    if(!ready) auto.checked=reports.checked=false
  }
  function paint() {
    const has=state.skill!=='absent'
    install.checked=has
    install.disabled=has || !state.node
    auto.checked=prefs.registration==='ai' && state.hook!=='absent'
    reports.checked=!!prefs.completionReport
    remove.hidden=state.skill!=='managed' && state.hook!=='managed'
    $('setup-hook-info').hidden=state.hook==='external'
    paintStatus()
    toggle()
  }
  function paintStatus() {
    issue.textContent=translate(problem)
    if(!state) return
    $('setup-tools').replaceChildren()
    for(const [name,found] of [['Codex CLI',state.codex],['Node.js',state.node]]) {
      const chip=document.createElement('span')
      chip.textContent=name+(found?' ✓':' · '+translate('찾을 수 없음'))
      chip.className=found?'ready':''
      $('setup-tools').append(chip)
    }
    info.textContent=state.skill==='modified'||state.hook==='modified'?translate('직접 변경한 파일이 있어요. 해당 파일을 확인해 주세요.'):
      state.skill==='external'||state.hook==='external'?translate('기존 설정을 찾았어요. 기존 파일은 그대로 유지됩니다.'):
      state.skill==='managed'?translate('Session Tracker가 설치한 스킬입니다.'):''
  }
  language.onchange=async()=>{
    const id=++previewId, code=language.value
    try {
      const pack=await api.plugin.request('board.locale',{language:code})
      if(id!==previewId || !dialog.open) return
      if(pack?.code!==code) throw Error()
      translate=preview([dialog,confirm],pack)
      paintStatus()
    } catch {
      if(id!==previewId || !dialog.open) return
      language.value=dialog.lang
      warn('오르카 연결 또는 로컬 저장소를 확인해 주세요.')
    }
  }
  dialog.onclose=()=>{
    ++previewId
    translate=preview([dialog,confirm])
  }
  function lock(value){
    busy=close.disabled=save.disabled=remove.disabled=value
    for (const control of dialog.querySelectorAll('select,input')) control.disabled=value
    if(!value && state) paint()
  }
  async function open(){
    const id=++seq
    $('options').close()
    state=prefs=null
    translate=preview([dialog,confirm])
    problem=''
    remove.hidden=true
    issue.textContent=info.textContent=''
    $('setup-tools').replaceChildren()
    language.replaceChildren(...[...$('language').options].map(o=>new Option(o.text,o.value)))
    language.value=window.boardI18n.code
    install.checked=auto.checked=reports.checked=false
    dialog.showModal()
    lock(true)
    close.disabled=false
    try {
      const [settings,status]=await Promise.all([api.plugin.request('board.settings',{}),request('status').catch(()=>null)])
      if(id!==seq || !dialog.open) return
      prefs=settings
      state=status
      language.value=settings.language
      lock(false)
      if(!state) {
        install.disabled=reports.disabled=auto.disabled=true
        warn('자동 설정을 사용할 수 없어요. README.md에서 수동 설정 방법을 확인해 주세요.')
      }
    } catch {
      busy=close.disabled=false
      warn('오르카 연결 또는 로컬 저장소를 확인해 주세요.')
    }
  }
  install.onchange=toggle
  close.onclick=finish
  dialog.oncancel=e=>{if(busy && close.disabled)e.preventDefault();else api.storage?.set(key,true).catch(()=>{})}
  remove.onclick=()=>confirm.showModal()
  $('setup-cancel-remove').onclick=()=>confirm.close()
  async function apply(cleanup) {
    const value={language:language.value}
    const wantsSkill=install.checked, wantsHook=auto.checked, wantsReport=reports.checked
    const changeHook=!auto.disabled
    lock(true)
    warn('')
    try {
      if(cleanup) {
        await request('remove',{confirm:true})
        await write({registration:'manual',completionReport:false})
        await load()
        return await openAfterCleanup()
      }
      if(state) {
        if(wantsSkill && (state.skill==='absent' || wantsHook && state.hook==='absent'))
          await request('install',{auto:wantsHook,confirm:true})
        if(state.hook==='managed' && !wantsHook && changeHook && prefs.registration==='ai')
          await request('disable',{confirm:true})
        if(changeHook && wantsHook) value.registration='ai'
        else if(changeHook && prefs.registration==='ai' && state.hook!=='absent') value.registration='manual'
        if(wantsSkill) value.completionReport=wantsReport
      }
      await write(value)
      finish()
      await load()
    } catch {
      state=await request('status').catch(()=>null)
      warn('설정을 마치지 못했어요. 파일이 변경됐는지, 폴더에 쓰기 권한이 있는지 확인해 주세요.')
    } finally {
      lock(false)
      if (!state) install.disabled=reports.disabled=auto.disabled=true
    }
  }
  async function openAfterCleanup(){
    state=await request('status')
    prefs=await api.plugin.request('board.settings',{})
  }
  save.onclick=()=>apply(false)
  $('setup-confirm-remove').onclick=()=>{confirm.close();apply(true)}
  $('setup-open').onclick=open
  if(document.body.hasAttribute('data-welcome')) {
    initial.then(async()=>{
      if(!await api.storage?.get(key) && !document.querySelector('dialog[open]')) await open()
    }).catch(()=>{})
  }
}
