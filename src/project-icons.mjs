import { readFileSync } from 'node:fs'
import { validId } from '../skill/task-tracker/scripts/tasks.mjs'
import desktop from '../vendor/desktop.cjs'

// Lucide's packaged shape data is local. A project supplies only a lookup key.
let glyphs
const glyphKey=name=>name.replace(/[-_]/g,'').toLowerCase()
function glyph(name) {
  if (typeof name!=='string' || !/^[\w-]{1,40}$/.test(name)) return
  if (!glyphs) {
    try {
      const data=JSON.parse(readFileSync(new URL('../vendor/lucide-nodes.json',import.meta.url),'utf8'))
      glyphs=new Map(Object.entries(data).map(([k,v])=>[glyphKey(k),v]))
    } catch { return }
  }
  return glyphs.get(glyphKey(name))
}
function bitmap(src) {
  return typeof src==='string' && src.length<=409600 &&
    /^data:image\/(?:png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(src)
}

// Use the same thumbnails as Orca's sidebar. The webview never receives a
// network address, file path, image label or the rest of the repo metadata.
export async function readProjectIcons(ids,run,readBatch) {
  const {repos,repoIconIds}=await run('repo','list')
  if (!Array.isArray(repos)) throw new Error('프로젝트 목록을 확인하지 못했어요.')
  const wanted=new Set(ids)
  const byIcon=new Map(), out=Object.create(null)
  for (const {id,repoIcon:icon} of repos) {
    if (!wanted.has(id) || !icon) continue
    if (icon.type==='image') {
      if (bitmap(icon.src)) out[id]={src:icon.src}
      const token=repoIconIds?.['local|'+id]
      if (readBatch && validId(token) && token.length<=64) {
        if (!byIcon.has(token)) byIcon.set(token,[])
        byIcon.get(token).push(id)
      }
    } else if (icon.type==='letters' || icon.type==='emoji') {
      const text=icon.type==='letters'?icon.text:icon.emoji
      if (typeof text==='string' && text.trim() && text.length<=32) out[id]={text:text.trim()}
    } else if (icon.type==='lucide') {
      const nodes=glyph(icon.name)
      if (nodes) out[id]={nodes}
    }
  }
  const tokens=[...byIcon.keys()]
  for (let i=0;i<tokens.length;i+=16) {
    const group=tokens.slice(i,i+16)
    try {
      const result=await readBatch(group)
      for (const {id,dataUrl} of result.icons) {
        if (!group.includes(id) || !bitmap(dataUrl)) continue
        for (const repo of byIcon.get(id)) out[repo]={src:dataUrl}
      }
    } catch { /* A local upload still works on hosts without the thumbnail API. */ }
  }
  return out
}

export async function readThumbnails(orca,ids,connect=desktop.connectLocal) {
  const allowed=async write=>!write && !!orca.grantedCapabilities?.includes('workspace:read')
  const local=await connect(allowed)
  return local.read('sidebarInputs.repoIcons',{ids},4500)
}

// Fetch once per set of represented local projects, outside the status/stop
// path. A manual refresh also picks up an icon change on the same project.
export function projectIconCache(load,notify) {
  let icons={}, key='', last=0, pending=false, queued
  function refresh(wanted,next) {
    key=next
    pending=true
    Promise.resolve().then(()=>wanted.length?load(wanted):{}).then(fresh=>{
      const changed=JSON.stringify(fresh)!==JSON.stringify(icons)
      icons=fresh
      if (changed) notify()
    }).catch(()=>{}).finally(()=>{
      last=Date.now()
      pending=false
      if (queued) {
        const request=queued
        queued=null
        refresh(request.wanted,request.next)
      }
    })
  }
  return (ids,force=false)=>{
    const wanted=[...new Set(ids.filter(validId))].sort()
    const next=JSON.stringify(wanted)
    if (pending) {
      if (force || next!==key || queued) queued={wanted,next}
    } else if (force || next!==key || Date.now()-last>=60000) refresh(wanted,next)
    return Object.fromEntries(wanted.filter(id=>Object.hasOwn(icons,id)).map(id=>[id,icons[id]]))
  }
}
