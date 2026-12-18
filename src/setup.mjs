import { access, lstat, mkdir, readFile, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash, randomUUID } from 'node:crypto'
import { codexExecutable } from './summarize.mjs'

const bundle=fileURLToPath(new URL('../skill/task-tracker/',import.meta.url))
const names=['SKILL.md',...['group','journal','languages','location','register','registry','report','tasks'].map(n=>'scripts/'+n+'.mjs')]
const marker='.session-board-install.json'
const rule=[
  '<!-- session-board:auto:v1 -->',
  'For a new task in a local Orca session, once per distinct goal run `node "$HOME/.codex/skills/task-tracker/scripts/register.mjs" --auto "one sentence without secrets"`. Continue if unavailable. Never register a completion report. Use $task-tracker for grouping and reports.',
  '<!-- /session-board:auto -->'
].join('\n')
const created='<!-- session-board:created -->\n'+rule+'\n'
const appended='\n\n'+rule+'\n'
const blocked=()=>new Error('Session Tracker setup could not safely change these files.')
const sha=data=>createHash('sha256').update(data).digest('hex')
const stat=async path=>{try{return await lstat(path)}catch(e){if(e.code!=='ENOENT')throw e}}
async function ordinary(path,folder=false) {
  const s=await stat(path)
  if(s && (s.isSymbolicLink() || (folder?!s.isDirectory():!s.isFile() || s.size>1024*1024 || s.nlink!==1))) throw blocked()
  return s
}
async function existsOnPath(cmd,env) {
  const paths=isAbsolute(cmd)?[cmd]:(env.PATH||'').split(delimiter).filter(isAbsolute)
    .map(dir=>join(dir,cmd+(process.platform==='win32'?'.exe':'')))
  for(const path of paths) {
    try {await access(path,constants.X_OK);return true} catch {}
  }
  return false
}
async function tools(env) {
  const [codex,node]=await Promise.all([existsOnPath(codexExecutable(env),env),existsOnPath('node',env)])
  return {codex,node}
}
async function skillState(target) {
  if(!await ordinary(target,true)) return 'absent'
  const file=join(target,marker)
  if(!await ordinary(file)) return 'external'
  try {
    const receipt=JSON.parse(await readFile(file,'utf8'))
    if(receipt.format!==1 || !receipt.files) return 'modified'
    await ordinary(join(target,'scripts'),true)
    const files=await readdir(target)
    if(files.length!==3 || (await readdir(join(target,'scripts'))).length!==names.length-1) return 'modified'
    for(const name of names) {
      const path=join(target,name)
      if(!await ordinary(path) || sha(await readFile(path))!==receipt.files[name]) return 'modified'
    }
    return 'managed'
  } catch {return 'modified'}
}
async function copySkill(parent,target) {
  const temp=join(parent,'.session-board-'+randomUUID())
  await mkdir(temp,{mode:0o700})
  try {
    await mkdir(join(temp,'scripts'),{mode:0o700})
    const files={}
    for (const name of names) {
      const bytes=await readFile(join(bundle,name))
      await writeFile(join(temp,name),bytes,{flag:'wx',mode:0o600})
      files[name]=sha(bytes)
    }
    await writeFile(join(temp,marker),JSON.stringify({format:1,files}),{flag:'wx',mode:0o600})
    if(await stat(target)) throw blocked()
    await rename(temp,target)
  } finally {await rm(temp,{recursive:true,force:true})}
}
async function readDocument(path) {
  const info=await ordinary(path)
  if(!info) return {text:'',mode:0o600,exists:false}
  const data=await readFile(path),text=data.toString('utf8')
  if(text.includes('\0') || !Buffer.from(text).equals(data)) throw blocked()
  return {text,mode:info.mode & 0o777,exists:true}
}
function hookState(text) {
  if (text.includes(rule)) return 'managed'
  if (text.includes('<!-- session-board:auto:')) return 'modified'
  return /task-tracker[\\/]scripts[\\/]register\.mjs/i.test(text)?'external':'absent'
}
async function replaceDocument(path,before,next) {
  const tmp=path+'.'+randomUUID()+'.tmp'
  try {
    await writeFile(tmp,next,{flag:'wx',mode:before.mode})
    const now=await readDocument(path)
    if(now.exists!==before.exists || now.text!==before.text) throw blocked()
    await rename(tmp,path)
  } finally {await rm(tmp,{force:true})}
}

// Only these fixed destinations may be touched. Status contains flags, no user text or paths.
export function createSetup({home=homedir(),env=process.env,detect=tools}={}) {
  const root=join(home,'.codex'), parent=join(root,'skills'), target=join(parent,'task-tracker')
  const doc=join(root,'AGENTS.md')
  let queue=Promise.resolve()
  async function operate({action,auto=false,confirm=false}) {
    if(!['status','install','remove','disable'].includes(action) || (action!=='status' && confirm!==true)) throw blocked()
    if(env.CODEX_HOME && relative(root,env.CODEX_HOME)!=='') throw blocked()
    await ordinary(root,true)
    await ordinary(parent,true)
    const skill=await skillState(target)
    const before=await readDocument(doc)
    const hook=hookState(before.text)
    if(action==='status') return {...await detect(env),skill,hook}
    if(action==='install') {
      if(skill!=='absent' && skill!=='managed') throw blocked()
      if(auto && hook==='modified') throw blocked()
      if(skill==='absent') {
        await mkdir(parent,{recursive:true,mode:0o700})
        await copySkill(parent,target)
      }
      if(auto===true && hook==='absent') await replaceDocument(doc,before,before.exists?before.text+appended:created)
    } else {
      if(skill==='modified' && action==='remove' || hook==='modified') throw blocked()
      if(hook==='managed') {
        if(before.text===created) {
          if((await readDocument(doc)).text!==created) throw blocked()
          await rm(doc)
        } else {
          const block=[created,appended,rule].find(item=>before.text.includes(item))
          await replaceDocument(doc,before,before.text.replace(block,''))
        }
      }
      if(action==='remove' && skill==='managed') {
        if(await skillState(target)!=='managed') throw blocked()
        // Never recursively delete a user's skills directory or any unrecognized file.
        for(const file of names) await rm(join(target,file))
        await rmdir(join(target,'scripts'))
        await rm(join(target,marker))
        await rmdir(target)
      }
    }
    return operate({action:'status'})
  }
  return input=>{
    const result=queue.then(()=>operate(input))
    queue=result.catch(()=>{})
    return result
  }
}
