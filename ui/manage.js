// Session selection is local until confirmation. Apply only changed relationships.
'use strict'
window.createManagement = function ({ $, api, el, icon, toast, load, sessionInfo, revealGroup }) {
  const {t,fmt,message:translated}=window.boardI18n
  const dialog = $('manager'), options = $('options')
  const request = (name,input,opts) => api.plugin.request('board.'+name,input,opts)
  let parent, candidates = [], visible = [], initial, selected, working, ticket = 0
  let hasBulkDraft=false, manualData, catalogSignature=''
  const project=$('reg-project'), tree=$('reg-worktree'), session=$('session')
  const sortByName=(a,b)=>a.localeCompare(b,document.documentElement.lang,{numeric:true,sensitivity:'base'})
  function optionsFor(select,placeholder,items,keep='') {
    select.replaceChildren(new Option(placeholder,''),...items.map(([id,name])=>new Option(name,id)))
    if (keep && items.some(([id])=>id===keep)) select.value=keep
    select.disabled=!items.length
  }
  function projectOptions(trees) {
    const names=new Map(trees.map(entry=>[entry.projectKey,(entry.project || t('로컬 프로젝트'))+(entry.remote?'  ☁ '+entry.remote:'')]))
    const counts=new Map()
    for (const name of names.values()) counts.set(name,(counts.get(name)||0)+1)
    return [...names].map(([key,name])=>[key,counts.get(name)>1?name+' · #'+key.slice(0,6):name])
      .sort((a,b)=>sortByName(a[1],b[1]))
  }
  function selectSession() {
    $('save').disabled=!session.value
    const all=manualData.byTree.get(tree.value) || []
    $('hint').textContent=translated(manualData.warning) || (!project.options[1]?t('현재 등록할 수 있는 로컬 프로젝트가 없어요.'):
      !project.value?t('프로젝트를 고르면 해당 워크트리가 표시됩니다.'):
      !tree.value?t('세션을 열어 둔 워크트리를 선택하세요.'):
      !all.length?t('이 워크트리에는 오르카에서 확인되는 세션이 없어요. 세션을 열면 여기에 표시됩니다.'):
      session.disabled?t('이 워크트리의 세션은 모두 등록되어 있어요.'):
      session.value?t('등록하면 오르카가 세션 상태를 자동으로 반영합니다.'):t('아직 등록하지 않은 세션만 표시됩니다.'))
  }
  function selectTree(keep='') {
    const items=(manualData.byTree.get(tree.value)||[]).filter(s=>!s.registered)
      .map(s=>[s.id,[s.label && s.label!==s.id?s.label:t('제목 없음'),s.agent,'#'+s.id.slice(0,6)].filter(Boolean).join(' · ')])
    optionsFor(session,!tree.value?t('워크트리를 먼저 선택하세요'):items.length?t('세션 선택'):t('등록할 세션 없음'),items,keep)
    selectSession()
  }
  function selectProject(keepTree='',keepSession='') {
    const trees=manualData.worktrees.filter(t=>t.projectKey===project.value).sort((a,b)=>sortByName(a.workspace,b.workspace))
    const names=new Set(), duplicates=new Set()
    for (const t of trees) { if (names.has(t.workspace)) duplicates.add(t.workspace); names.add(t.workspace) }
    const items=trees.map(entry=>{
      const all=manualData.byTree.get(entry.worktreeKey) || []
      const count=all.filter(s=>!s.registered).length
      const hint=all.length ? count?t('미등록')+' '+count:t('모두 등록됨') : t('세션 없음')
      const extra=duplicates.has(entry.workspace)?' ('+(entry.branch && entry.branch!==entry.workspace?entry.branch:'#'+entry.worktreeKey.slice(0,6))+')':''
      return [entry.worktreeKey,entry.workspace+extra+' · '+hint]
    })
    optionsFor(tree,project.value?t('워크트리 선택'):t('프로젝트를 먼저 선택하세요'),items,keepTree)
    selectTree(keepSession)
  }
  project.onchange=()=>selectProject()
  tree.onchange=()=>selectTree()
  session.onchange=selectSession
  function fillManual(result,preserve) {
    const byTree=new Map()
    for (const s of result.choices) {
      if (!byTree.has(s.worktreeKey)) byTree.set(s.worktreeKey,[])
      byTree.get(s.worktreeKey).push(s)
    }
    manualData={worktrees:result.worktrees,byTree,warning:result.warning}
    optionsFor(project,t('프로젝트 선택'),projectOptions(result.worktrees),preserve?project.value:'')
    selectProject(preserve?tree.value:'',preserve?session.value:'')
  }
  function setBusy(value) {
    working = value
    for (const id of ['confirm','retry','rescan','select-all','scope','find-session','batch-project','summarize-new']) $(id).disabled=value
    $('choices').inert=value
  }
  function changed() {
    const add = [...selected].filter(id=>!initial.has(id))
    const remove = [...initial].filter(id=>!selected.has(id))
    return {add,remove}
  }
  function checkable(s) {
    return parent ? !s.coordinator && !s.outsideParent : !s.registered
  }
  // Moving a session away from another coordinator must be an individual choice.
  const selectableTogether=s=>!parent && !s.registered
  function counts() {
    const {add,remove} = changed()
    $('summarize-option').hidden=!parent || !candidates.some(s=>!s.registered && add.includes(s.id))
    $('group-privacy').hidden=$('summarize-option').hidden || !$('summarize-new').checked
    const boxes = visible.filter(selectableTogether)
    const n = boxes.filter(s=>selected.has(s.id)).length
    $('select-all').checked = !!n && n===boxes.length
    $('select-all').indeterminate = n>0 && n<boxes.length
    $('select-all').disabled = !boxes.length || working
    $('confirm').disabled = working || !(add.length+remove.length)
    $('confirm').textContent = parent ? t('변경 적용') : (add.length ? fmt(t('등록 및 요약 {0}건'),add.length) : t('등록 및 요약'))
    const outside=add.length-n
    $('tally').textContent = parent ? fmt(t('추가 {0} · 해제 {1}'),add.length,remove.length) :
      outside ? fmt(t('총 {0}개 선택 · 필터 밖 {1}개'),add.length,outside) : fmt(t('등록됨 {0} · 선택 {1}'),initial.size,add.length)
    const retries = visible.filter(s=>s.origin==='fallback').length
    $('retry').hidden = !!parent || !retries
    $('retry').textContent = fmt(t('요약 재시도 {0}건'),retries)
    $('retry').disabled = working || !!add.length
  }
  function display() {
    const search = $('find-session').value.trim().toLowerCase()
    const scope = $('scope').value
    const selectedProject=parent?'':$('batch-project').value
    visible = candidates.filter(s=> {
      if (selectedProject && s.projectKey!==selectedProject) return false
      if (scope==='new' && s.registered || scope==='registered' && !s.registered ||
          scope==='linked' && s.parent!==parent?.id || scope==='available' && (s.coordinator || s.parent || s.outsideParent)) return false
      return [s.title,s.label,s.project,s.workspace,s.id,s.agent,s.model,s.effort,s.parentTitle].join(' ').toLowerCase().includes(search)
    })
    const list = $('choices')
    list.replaceChildren()
    for (const s of visible) {
      const label = el('label','choice')
      const box = el('input')
      box.type = 'checkbox'
      box.value = s.id
      box.checked = selected.has(s.id)
      box.disabled = !checkable(s)
      box.onchange = () => {
        if (box.checked) selected.add(s.id)
        else selected.delete(s.id)
        counts()
      }
      const info = el('span','choice-info')
      const text = s.title || s.label || s.id
      const meta = el('small','choice-location')
      const treeName=el('span','choice-worktree')
      treeName.title=s.workspace || t('기본 워크트리')
      treeName.append(icon('branch'),el('span','',treeName.title))
      meta.append(treeName)
      if (s.project && !selectedProject) meta.append(el('span','choice-project truncate',s.project))
      meta.append(el('span','session-id','#'+s.id.slice(0,8)))
      info.append(el('strong','',text),meta,sessionInfo(s,'choice'))
      label.title = [s.label, s.id].filter(Boolean).join(' · ')
      if (parent && s.parent && s.parent!==parent.id)
        info.append(el('small','move-note',fmt(t('선택하면 ‘{0}’에서 옮깁니다.'),s.parentTitle||s.parent)))
      const badge = parent && s.outsideParent ? t('다른 그룹에 연결됨') :
        parent && s.coordinator ? t('총괄') : parent && s.parent===parent.id ? t('연결됨') :
        s.origin==='fallback' ? t('요약 대기') : s.registered ? t('등록됨') : t('미등록')
      label.append(box,info,el('span','state'+(s.registered?' saved':''),badge))
      list.append(label)
    }
    if (!visible.length) list.append(el('p','empty',t('조건에 맞는 세션이 없어요.')))
    counts()
  }
  async function scan(preserve=false,cached=null) {
    const manual=!$('form').hidden
    const stamp = ++ticket
    const keep = !manual && preserve ? changed() : {add:[],remove:[]}
    setBusy(true)
    const progress=manual?$('hint'):$('progress')
    progress.textContent=t('오르카 세션을 확인하고 있어요…')
    if (manual) {
      $('save').disabled=true
      $('picker').disabled=true
    }
    try {
        const result = cached || await request('view',{choose:true,background:true})
      if (stamp!==ticket || !dialog.open) return
      if (result.warning && !result.lastSync) throw new Error(result.warning)
      catalogSignature=JSON.stringify([result.worktrees,result.choices,result.warning])
      if (manual) {
        fillManual(result,preserve)
        $('picker').disabled=false
        setBusy(false)
        if (!preserve) project.focus()
        return
      }
      candidates=result.choices.filter(s=>s.id!==parent?.id)
      if (parent) {
        const current = result.cards.find(c=>c.id===parent.id)
        if (!current) throw new Error(t('총괄 카드가 바뀌었어요. 닫고 다시 열어 주세요.'))
        for (const c of current.children || []) if (!candidates.some(s=>s.id===c.id))
          candidates.push({...c,registered:true,parent:parent.id,label:t('세션 미연결')})
        candidates.sort((a,b)=>Number(b.parent===parent.id)-Number(a.parent===parent.id))
      } else {
        const names=new Map(result.worktrees.map(t=>[t.worktreeKey,t]))
        for (const s of candidates) {
          const entry=names.get(s.worktreeKey)
          if (entry) {s.workspace=entry.workspace; s.project=entry.project}
        }
        candidates.sort((a,b)=>Number(!!a.registered)-Number(!!b.registered) ||
          sortByName(a.project || '',b.project || '') || sortByName(a.workspace || '',b.workspace || ''))
        optionsFor($('batch-project'),t('전체 프로젝트'),projectOptions(candidates),preserve?$('batch-project').value:'')
      }
      initial=new Set(candidates.filter(s=>parent ? s.parent===parent.id : s.registered).map(s=>s.id))
      selected=new Set(initial)
      for (const s of candidates.filter(checkable)) {
        if (keep.add.includes(s.id) && (!parent || !s.parent)) selected.add(s.id)
        if (keep.remove.includes(s.id)) selected.delete(s.id)
      }
      $('progress').textContent=translated(result.warning) || ''
      setBusy(false)
      display()
    } catch(e) {
      progress.textContent=translated(e.message)
      $('rescan').disabled=false
      working=false
    }
  }
  function pane(type) {
    const manual=type==='single'||type==='edit'
    $('form').hidden=!manual
    $('multi').hidden=manual
    $('registration-tabs').hidden=type==='group'||type==='edit'
    $('rescan').hidden=type==='edit'
    $('single').setAttribute('aria-pressed',String(manual))
    $('bulk').setAttribute('aria-pressed',String(!manual))
    dialog.classList.toggle('manual',manual)
    $('management-title').textContent=type==='group'?t('하위 세션 관리'):type==='edit'?t('업무 수정'):t('업무 등록')
    $('dismiss').disabled=false
    if (!dialog.open) dialog.showModal()
  }
  function manual(editing,restore) {
    ++ticket
    parent=null
    $('picker').hidden=$('picker').disabled=editing
    pane(editing?'edit':'single')
    if (editing) return
    if (!restore) {
      optionsFor(project,t('프로젝트 확인 중…'),[])
      optionsFor(tree,t('프로젝트를 먼저 선택하세요'),[])
      optionsFor(session,t('워크트리를 먼저 선택하세요'),[])
    }
    scan(restore)
  }
  function open(card=null) {
    parent=card
    if (!parent && hasBulkDraft && dialog.open) {
      pane('bulk')
      scan(true)
      $('find-session').focus()
      return
    }
    hasBulkDraft=!parent
    initial=new Set()
    selected=new Set()
    candidates=visible=[]
    $('choices').replaceChildren()
    $('find-session').value=''
    $('tally').textContent=''
    $('retry').hidden=true
    $('all-new').hidden=!!parent
    $('batch-project').hidden=!!parent
    $('summarize-option').hidden=$('group-privacy').hidden=true
    $('summarize-new').checked=false
    $('summarize-new').onchange=counts
    $('group-privacy').textContent=t('선택한 세션의 제목과 최근 사용자 요청 최대 2개(각 400자 이내)를 Codex에 보냅니다. 계정 사용량이 소모될 수 있어요.')
    $('explain').textContent=parent ?
      fmt(t('‘{0}’ 아래에 둘 세션을 고르세요. 체크를 풀면 독립 카드로 돌아갑니다.'),parent.title) :
      t('확인하면 선택한 세션의 제목과 최근 사용자 요청 최대 2개(각 400자 이내)를 Codex로 요약합니다. 계정 사용량이 소모될 수 있어요. 등록된 업무는 그대로 유지합니다.')
    const filters=parent?[[t('전체 세션'),''],[t('보드 등록됨'),'registered'],[t('이 업무의 하위'),'linked'],[t('상위 없음'),'available']]:[[t('전체'),''],[t('미등록'),'new'],[t('등록됨'),'registered']]
    $('scope').replaceChildren(...filters.map(([text,value])=>new Option(text,value)))
    pane(parent?'group':'bulk')
    scan()
    $('find-session').focus()
  }
  $('dismiss').onclick=()=>dialog.close()
  dialog.oncancel=e=>{ if ($('dismiss').disabled) e.preventDefault() }
  $('rescan').onclick=()=>scan(true)
  $('scope').onchange=$('batch-project').onchange=display
  $('find-session').oninput=display
  $('select-all').onchange=()=>{
    for (const s of visible.filter(selectableTogether)) {
      if ($('select-all').checked) selected.add(s.id)
      else selected.delete(s.id)
    }
    display()
  }
  async function submit(retry=false) {
    if (working) return
    setBusy(true)
    $('dismiss').disabled=true
    $('single').disabled=true
    const {add,remove}=changed()
    let message=''
    try {
      let ids=retry ? visible.filter(s=>s.origin==='fallback').map(s=>s.id) : add
      if (parent) {
        const expected=Object.fromEntries(candidates.filter(s=>add.includes(s.id)).map(s=>[s.id,s.parent]))
        const summarizeNew=!$('summarize-option').hidden && $('summarize-new').checked
        const result=await request('group',{parent:parent.id,add,remove,expected,summarizeNew})
        ids=summarizeNew ? result.toSummarize || [] : []
        retry=true
        message=fmt(t('하위 세션 {0}개 추가 · {1}개 해제'),add.length,remove.length)
      }
      if (ids.length) {
        let registered=0, fallback=0, skipped=0
        for (let i=0;i<ids.length;i+=6) {
          $('progress').textContent=t('등록 및 요약 중…')+' '+i+' / '+ids.length
          const r=await request('batch',{ids:ids.slice(i,i+6),retry},{timeoutMs:115000})
          registered+=r.registered
          fallback+=r.fallback
          skipped+=r.skipped
        }
        message+=(message?' · ':'')+fmt(t('요약 완료 {0}건'),registered-fallback)
        if (fallback) message+=' · '+fmt(t('제목으로 등록 {0}건 (일괄 등록에서 재시도 가능)'),fallback)
        if (skipped) message+=' · '+fmt(t('건너뜀 {0}건'),skipped)
      }
      dialog.close()
      await load()
      if (parent) revealGroup(parent.id)
      toast(message)
    } catch(e) {
      const msg=translated(e.message)
      await scan(true)
      $('progress').textContent=msg
    } finally { $('dismiss').disabled=false; $('single').disabled=false }
  }
  $('confirm').onclick=()=>submit()
  $('retry').onclick=()=>submit(true)
  $('bulk').onclick=()=>{ if ($('multi').hidden) open() }
  dialog.addEventListener('close',()=>{ hasBulkDraft=false; ++ticket })

  function updateMode() {
    const mode=$('registration').value
    $('mode-hint').textContent={
      manual:t('보드 또는 스킬에서 직접 등록한 세션만 표시합니다.'),
      title:t('새 세션이 보이면 오르카 제목으로 등록합니다.'),
      ai:t('제목으로 먼저 등록합니다. 전역 지침을 읽은 Codex 세션이 업무를 한 줄로 요약하고, 다른 세션은 제목이 유지됩니다.')
    }[mode]
    $('projectScope').disabled=$('updateMode').disabled=mode==='manual'
    $('update-hint').textContent=mode==='manual' ? t('직접 수정한 설명만 반영합니다.') : {
      keep:t('첫 등록과 첫 요약 이후에는 직접 수정할 때만 바뀝니다.'),
      completed:t('보드에서 완료하기 전까지는 추가 지시가 와도 기존 설명을 유지합니다.'),
      ai:mode==='title'?t('제목 등록 모드에서는 오르카 제목이 바뀔 때 갱신합니다.'):t('Codex가 별개 업무로 판단하면 완료 전에도 설명을 바꿉니다.')
    }[$('updateMode').value]
    $('projects').hidden=mode==='manual' || $('projectScope').value==='all'
  }
  $('registration').onchange=$('projectScope').onchange=$('updateMode').onchange=updateMode
  $('preferences').onclick=async()=>{
    const stamp=++ticket
    $('options-error').textContent=t('설정을 확인하고 있어요…')
    $('options-save').disabled=true
    options.showModal()
    $('remote-settings').hidden=true
    $('remote-servers').replaceChildren()
    request('remotes',{}).then(({servers})=>{
      if (!options.open || stamp!==ticket || !servers.length) return
      for (const {key,name,enabled} of servers) {
        const row=el('label','tick'), box=el('input')
        box.type='checkbox'
        box.value=key
        box.defaultChecked=box.checked=enabled
        row.append(box,icon('cloud'),el('bdi','truncate',name))
        $('remote-servers').append(row)
      }
      $('remote-settings').hidden=false
    }).catch(()=>{})
    try {
      const {settings,choices}=await request('view',{catalog:true,background:true})
      if (!options.open || stamp!==ticket) return
      for (const key of ['language','registration','projectScope','updateMode']) $(key).value=settings[key]
      for (const key of ['excludeBots','resumeDone','completionReport']) $(key).checked=settings[key]
      const saved=settings.projectNames.split(/[\n,]/).map(x=>x.trim()).filter(Boolean)
      const names=[...new Set([...saved,...choices.map(s=>s.project).filter(Boolean)])].sort()
      $('projects').replaceChildren()
      for (const name of names) {
        const row=el('label','tick'), box=el('input')
        box.type='checkbox'
        box.value=name
        box.checked=saved.includes(name)
        row.append(box,el('span','',name))
        $('projects').append(row)
      }
      if (!names.length) $('projects').append(el('p','help',t('열려 있는 프로젝트가 없어요.')))
      updateMode()
      $('options-error').textContent=''
      $('options-save').disabled=false
    } catch(e) { $('options-error').textContent=translated(e.message) }
  }
  const storage=$('storage-dialog'), path=$('storage-path'), folderError=$('storage-error')
  let folder, folderBusy=false, storageTicket=0
  function folderControls(busy=false) {
    folderBusy=busy
    path.disabled=$('storage-browse').disabled=$('storage-default').disabled=busy || !folder
    $('storage-save').disabled=busy || !folder || !path.value.trim() || path.value.trim()===folder.path
    $('storage-close').disabled=busy && !!folder
  }
  path.oninput=()=>{folderError.textContent='';folderControls()}
  $('storage-settings').onclick=async()=>{
    const stamp=++storageTicket
    folder=null
    path.value=$('storage-current').textContent=folderError.textContent=''
    folderControls(true)
    storage.showModal()
    try {
      const result=await request('storage',{})
      if (stamp!==storageTicket || !storage.open) return
      folder=result
      path.value=$('storage-current').textContent=result.path
      $('storage-browse').hidden=!result.canBrowse
      folderControls()
      path.focus()
      path.select()
    } catch(e) {if(stamp===storageTicket) folderError.textContent=translated(e.message)}
  }
  $('storage-default').onclick=()=>{path.value=folder.defaultPath;path.oninput();path.focus()}
  $('storage-browse').onclick=async()=>{
    folderControls(true)
    folderError.textContent=''
    try {
      const result=await request('storage',{action:'browse'})
      if (result.path) path.value=result.path
    } catch {folderError.textContent=t('폴더를 열지 못했어요. 경로를 직접 입력해 주세요.')}
    finally {folderControls()}
  }
  $('storage-close').onclick=()=>storage.close()
  storage.oncancel=e=>{if (folderBusy && folder) e.preventDefault()}
  $('storage-save').onclick=async()=>{
    folderControls(true)
    folderError.textContent=t('파일 복사 및 확인 중…')
    try {
      await request('storage',{action:'change',path:path.value.trim()})
      storage.close()
      toast(t('저장 폴더를 변경했어요.'))
      await load()
    } catch(e) {folderError.textContent=translated(e.message)}
    finally {folderControls()}
  }
  $('settings-close').onclick=()=>options.close()
  $('old-sessions').onclick=()=>{ options.close(); open() }
  $('options-save').onclick=async()=>{
    const value={
      language:$('language').value,
      registration:$('registration').value, projectScope:$('projectScope').value,
      projectNames:[...$('projects').querySelectorAll('input:checked')].map(b=>b.value).join('\n'),
      updateMode:$('updateMode').value, excludeBots:$('excludeBots').checked, resumeDone:$('resumeDone').checked,
      completionReport:$('completionReport').checked
    }
    if (value.registration!=='manual' && value.projectScope==='include' && !value.projectNames)
      return $('options-error').textContent=t('자동으로 등록할 프로젝트를 선택해 주세요.')
    $('options-save').disabled=true
    try {
      await request('settings',{value})
      const servers=[...$('remote-servers').querySelectorAll('input')]
      if (servers.some(box=>box.checked!==box.defaultChecked))
        await request('remotes',{enabled:servers.filter(box=>box.checked).map(box=>box.value)})
      options.close()
      await load()
      toast(t('설정을 저장했어요.'))
    } catch(e) { $('options-error').textContent=translated(e.message) }
    finally { $('options-save').disabled=false }
  }
  function catalogTicket() {
    return dialog.open && !$('registration-tabs').hidden && !working && !$('dismiss').disabled ? ticket : null
  }
  function refreshCatalog(stamp,result) {
    if (stamp===null || stamp!==catalogTicket() || result.warning) return
    if (JSON.stringify([result.worktrees,result.choices,result.warning])===catalogSignature) return
    scan(true,result)
  }
  return {open,manual,catalogTicket,refreshCatalog}
}
