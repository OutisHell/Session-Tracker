// Shared by the worker and the offline preview. Persist only opaque project
// keys and display names, never local paths or task titles.
export function profileModel() {
  function initial() {
    return {revision:0,active:'',items:['personal','work'].map(id=>({id,name:'',projects:[]}))}
  }
  function summary(state) {
    return {active:state.active,revision:state.revision,
      items:state.items.map(({id,name,projects})=>({id,name,count:projects.length}))}
  }
  function catalog(trees,state) {
    const projects=new Map()
    for(const {projectKey:key,project:name,workspace,repoId,remote} of trees) {
      if(!key || projects.has(key)) continue
      projects.set(key,{key,name,workspace:workspace||'',repoId:repoId||'',available:true,...(remote?{remote}:{})})
    }
    for(const item of state.items) for(const p of item.projects) {
      if (!projects.has(p.key)) projects.set(p.key,{...p,available:false})
    }
    return [...projects.values()]
  }
  function change(state,input,projects,newId) {
    const {action,id,name,keys,revision}=input
    const current=state.items.find(p=>p.id===id)
    const stale=()=>new Error('프로필이 변경됐어요. 다시 열어 주세요.')
    if (id!=='' && !current) throw stale()
    if (action==='select') return {...state,active:id}
    if (revision!==state.revision) throw stale()
    const next={...state,revision:state.revision+1,items:[...state.items]}
    if (action==='delete' && current) {
      next.items=next.items.filter(p=>p.id!==id)
      if (next.active===id) next.active=''
      return next
    }
    if (action!=='save' || typeof name!=='string' || !name.trim() || name.trim().length>40 || !Array.isArray(keys))
      throw new Error('프로필 이름을 1~40자로 입력해 주세요.')
    const normalized=s=>s.trim().normalize('NFKC').toLowerCase()
    const defaultName=p=>p.id==='personal'?'개인':'회사'
    if (state.items.some(p=>p.id!==id && normalized(p.name || defaultName(p))===normalized(name)))
      throw new Error('이미 사용 중인 프로필 이름입니다.')
    const byKey=new Map(projects.map(p=>[p.key,p]))
    const selected=[...new Set(keys)].map(key=>{
      const project=byKey.get(key)
      if (!project) throw stale()
      return {key,name:project.name}
    })
    const entry={id:id||newId,name:input.keepDefault && current && !current.name?'':name.trim(),projects:selected}
    if (current) next.items[next.items.indexOf(current)]=entry
    else next.items.push(entry)
    next.active=entry.id
    return next
  }
  function allowed(state) {
    if (!state.active) return null
    return new Set(state.items.find(p=>p.id===state.active)?.projects.map(p=>p.key)||[])
  }
  return {initial,summary,catalog,change,allowed}
}
