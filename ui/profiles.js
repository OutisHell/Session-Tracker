'use strict'
window.createProfiles=function({$,api,el,toast,load,projectTile,remoteMark}) {
  const {t,fmt,message}=window.boardI18n
  const choose=$('profile'), dialog=$('profile-dialog'), form=$('profile-form')
  const editor=$('profile-edit'), name=$('profile-name'), search=$('profile-search')
  const projects=$('profile-projects'), error=$('profile-error')
  let state, config, editing, selected=new Set(), ticket=0, saving=false
  const label=p=>p.name || (p.id==='personal'?t('개인'):t('회사'))
  const request=input=>api.plugin.request('board.profiles',input)
  function update(next) {
    if (!next) return false
    const changed=!!state && (state.active!==next.active || state.revision!==next.revision)
    const labels=[new Option(t('전체 업무'),''),...next.items.map(p=>new Option(label(p),p.id)),new Option(t('프로필 관리')+'…','manage')]
    if (!state || changed || choose.options[0].text!==labels[0].text) {
      choose.replaceChildren(...labels)
      choose.value=next.active
      choose.title=choose.selectedOptions[0]?.text || ''
      choose.parentElement.classList.toggle('is-filtered',!!next.active)
    }
    state=next
    choose.disabled=saving
    return changed
  }
  function empty() {
    return !!state?.active && !state.items.find(p=>p.id===state.active)?.count
  }
  function setBusy(value) {
    saving=value
    choose.disabled=value
    form.inert=$('profile-removal').inert=value
    $('profile-close').disabled=value
  }
  async function change(input) {
    if (saving) return
    setBusy(true)
    error.textContent=''
    try {
      await request(input)
      if (dialog.open) dialog.close()
      await load()
    } catch(e) {
      if (dialog.open) error.textContent=message(e.message)
      else {toast(message(e.message),'error');await load()}
    } finally {setBusy(false)}
  }
  const switchTo=id=>change({action:'select',id})
  choose.onchange=()=>{
    const id=choose.value
    choose.value=state.active
    if (id==='manage') open()
    else if (id!==state.active) switchTo(id)
  }
  function count() {
    $('profile-count').textContent=selected.size+' / '+config.catalog.length
  }
  function display() {
    const query=search.value.trim().toLowerCase()
    const matches=config.catalog.filter(p=>[p.name,p.workspace,p.key.slice(0,6)].join(' ').toLowerCase().includes(query))
    projects.replaceChildren()
    for(const item of matches) {
      const row=el('label','profile-project')
      const box=el('input')
      box.type='checkbox'
      box.value=item.key
      box.checked=selected.has(item.key)
      box.onchange=()=>{
        if (box.checked) selected.add(item.key)
        else selected.delete(item.key)
        count()
      }
      const title=el('span','profile-project-name',item.name)
      title.dir='auto'
      if (item.remote) title.prepend(remoteMark(item),' ')
      row.append(box,projectTile({project:item.name,repoId:item.repoId},config.icons || {}),title)
      if (!item.available) row.append(el('small','',t('현재 미연결')))
      else if (config.duplicates.has(item.name))
        row.append(el('small','truncate',[item.workspace,'#'+item.key.slice(0,6)].filter(Boolean).join(' · ')))
      projects.append(row)
    }
    if (!matches.length) projects.append(el('p','empty',query?t('검색 결과가 없어요'):t('열려 있는 프로젝트가 없어요.')))
    count()
  }
  function edit(id) {
    editing=config.items.find(p=>p.id===id)
    const options=config.items.map(p=>new Option(label(p),p.id))
    if (!editing) options.push(new Option(t('새 프로필'),''))
    editor.replaceChildren(...options)
    editor.value=editing?.id || ''
    name.value=editing?label(editing):''
    selected=new Set(editing?.projects.map(p=>p.key)||[])
    $('profile-delete').hidden=!editing
    $('profile-new').disabled=!editing
    $('profile-removal').hidden=true
    form.hidden=false
    error.textContent=search.value=''
    display()
    if (!editing) name.focus()
  }
  async function open() {
    if (saving || dialog.open) return
    const stamp=++ticket
    config=null
    form.hidden=$('profile-removal').hidden=true
    error.classList.add('loading')
    error.textContent=t('프로젝트 확인 중…')
    dialog.showModal()
    try {
      const result=await request({})
      if (!dialog.open || stamp!==ticket) return
      config=result
      const seen=new Set()
      config.duplicates=new Set()
      for(const p of config.catalog) {
        if (seen.has(p.name)) config.duplicates.add(p.name)
        seen.add(p.name)
      }
      config.catalog.sort((a,b)=>a.name.localeCompare(b.name,document.documentElement.lang,{numeric:true}))
      edit(config.active || config.items[0]?.id || '')
    } catch(e) {if (stamp===ticket) error.textContent=message(e.message)}
    finally {if (stamp===ticket) error.classList.remove('loading')}
  }
  editor.onchange=()=>edit(editor.value)
  search.oninput=display
  $('profile-new').onclick=()=>edit('')
  $('profile-close').onclick=()=>dialog.close()
  dialog.oncancel=e=>{if (saving) e.preventDefault()}
  dialog.onclose=()=>{++ticket}
  $('profile-settings').onclick=()=>{$('options').close();open()}
  form.onsubmit=e=>{
    e.preventDefault()
    if (!config) return
    const trimmed=name.value.trim()
    const normalize=text=>text.normalize('NFKC').toLowerCase()
    if (!trimmed) {error.textContent=t('프로필 이름을 1~40자로 입력해 주세요.');name.focus();return}
    if (normalize(trimmed)===normalize(t('전체 업무')) ||
        config.items.some(p=>p!==editing && normalize(label(p))===normalize(trimmed))) {
      error.textContent=t('이미 사용 중인 프로필 이름입니다.')
      name.focus()
      return
    }
    change({action:'save',id:editing?.id || '',name:trimmed,keys:[...selected],revision:config.revision,
      keepDefault:!!editing && !editing.name && trimmed===label(editing)})
  }
  $('profile-delete').onclick=()=>{
    error.textContent=''
    $('profile-delete-title').textContent=fmt(t('‘{0}’ 프로필을 삭제할까요?'),label(editing))
    form.hidden=true
    $('profile-removal').hidden=false
    $('profile-back').focus()
  }
  $('profile-back').onclick=()=>{
    $('profile-removal').hidden=true
    form.hidden=false
    $('profile-delete').focus()
  }
  $('profile-confirm').onclick=()=>change({action:'delete',id:editing.id,revision:config.revision})
  return {update,open,empty,switchTo}
}
