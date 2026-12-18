// Archive the exact tagged tree. No working files or local settings are included.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root=fileURLToPath(new URL('../',import.meta.url))
const git=(...args)=>execFileSync('git',args,{cwd:root,maxBuffer:32*1024*1024})
const {version}=JSON.parse(await readFile(join(root,'orca-plugin.json'),'utf8'))
if(!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Expected a numeric X.Y.Z manifest version')
const tag='v'+version
if(!git('rev-parse','refs/tags/'+tag+'^{commit}').equals(git('rev-parse','HEAD')))
  throw Error('HEAD must match '+tag)
if(git('status','--porcelain','--untracked-files=no').length) throw Error('Commit tracked changes before packaging')
const name='session-tracker-'+tag+'.zip'
const bytes=git('archive','--format=zip','refs/tags/'+tag)
const sha=createHash('sha256').update(bytes).digest('hex')
const folder=join(root,'release',tag)
await mkdir(folder,{recursive:true})
async function save(file,content){
  const path=join(folder,file)
  try {await writeFile(path,content,{flag:'wx'})}
  catch(e){
    if(e.code!=='EEXIST' || !(await readFile(path)).equals(Buffer.from(content))) throw e
  }
}
await save(name,bytes)
await save('SHA256SUMS',sha+'  '+name+'\n')
console.log(name,sha)
