// Bind only markup shipped with the panel. Session names, task titles and
// project names are user data, even when they happen to match a UI string.
(() => {
  'use strict'
  const bindings=[]
  const tree=document.createTreeWalker(document.documentElement,NodeFilter.SHOW_TEXT)
  for(let node=tree.nextNode();node;node=tree.nextNode()) {
    if (node.parentElement.closest('script,style')) continue
    const source=node.data.trim()
    if (/[가-힣]/.test(source)) bindings.push([node,null,source])
  }
  for(const node of document.querySelectorAll('[title],[aria-label],[placeholder]')) {
    for(const attr of ['title','aria-label','placeholder']) {
      const source=node.getAttribute(attr)
      if (source && /[가-힣]/.test(source)) bindings.push([node,attr,source])
    }
  }
  let messages={}, code
  const t=source=>Object.hasOwn(messages,source) && typeof messages[source]==='string' && messages[source] || source
  const fmt=(template,...values)=>template.replace(/\{(\d+)\}/g,(_,n)=>String(values[n]??''))
  function message(value) {
    if (!value || typeof value!=='string') return value || ''
    const running=/^(내부 작업 중|백그라운드 실행 중) (\d+)개$/.exec(value)
    if (running) return fmt(t(running[1]+' {0}개'),running[2])
    const warning=/^(.*?)\s*읽을 수 없는 업무 (\d+)건을 제외했어요\.$/.exec(value)
    if (warning) return [t(warning[1]),fmt(t('읽을 수 없는 업무 {0}건을 제외했어요.'),warning[2])].filter(Boolean).join(' ')
    return t(value)
  }
  function render(translate,roots) {
    for(const [node,attr,key] of bindings) {
      if (!node.isConnected || (roots && !roots.some(root=>root.contains(node)))) continue
      if (attr) node.setAttribute(attr,translate(key))
      else node.data=translate(key)
    }
  }
  // A language preview must never change the active board or its saved settings.
  function preview(roots,pack) {
    const translate=pack ? key=>pack.messages[key] || key : t
    for (const root of roots) {
      root.lang=pack?.code || code
      root.dir=pack?.dir || document.documentElement.dir
    }
    render(translate,roots)
    return translate
  }
  function install(pack) {
    if (code===pack.code) return false
    code=pack.code
    messages=pack.messages || {}
    document.documentElement.lang=code
    document.documentElement.dir=pack.dir
    render(t)
    const select=document.getElementById('language')
    select.replaceChildren(...pack.options.map(([locale,name])=>new Option(name,locale)))
    select.value=code
    return true
  }
  window.boardI18n={get code(){return code},install,preview,t,fmt,message}
})()
