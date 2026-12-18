import { constants } from 'node:fs'
import { mkdir, readFile, readdir, realpath, rename, copyFile, unlink, rmdir } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readLocation, samePath } from '../skill/task-tracker/scripts/location.mjs'
import { locked, writeState } from '../skill/task-tracker/scripts/registry.mjs'

const invalid=()=>new Error('비어 있는 다른 로컬 폴더의 전체 경로를 입력해 주세요.')
const conflict=()=>new Error('저장 폴더에 다른 파일이나 변경된 기록이 있어요. 빈 폴더를 선택해 주세요.')
const managed=/^(?:[\w-]{1,160}\.(?:json|history|archive)|(?:links|board|settings)\.state)$/
function contains(parent,child) {
  const rel=relative(parent,child)
  return !isAbsolute(rel) && rel!=='..' && !rel.startsWith('..'+sep)
}
async function inventory(dir,strict=false) {
  const files=[]
  for(const entry of await readdir(dir,{withFileTypes:true})) {
    if (entry.isFile() && managed.test(entry.name)) files.push(entry.name)
    else if (strict && !(entry.isDirectory() && /^\.session-board-backup-[\da-f-]{36}$/.test(entry.name))) throw conflict()
    else if (!entry.isFile() && managed.test(entry.name)) throw conflict()
  }
  const hash=createHash('sha256')
  for(const name of files.sort()) {
    const digest=createHash('sha256').update(await readFile(join(dir,name))).digest('hex')
    hash.update(name+'\0'+digest+'\n')
  }
  return {files,hash:hash.digest('hex')}
}
export async function changeStorage(root,source,value) {
  if (typeof value!=='string' || !isAbsolute(value.trim()) || /[\x00-\x1f]/.test(value) ||
      (process.platform==='win32' && !/^[a-z]:[\\/]/i.test(value.trim()))) throw invalid()
  const dest=resolve(value.trim())
  if (samePath(dest,source)) return source
  const check=(from,to)=>{
    if (contains(from,to) || contains(to,from) || contains(to,root)) throw invalid()
  }
  check(source,dest)
  await mkdir(dest,{recursive:true,mode:0o700})
  check(await realpath(source),await realpath(dest))
  return locked(source,async()=>{
    const config=readLocation(root)
    if (!samePath(source,config.path)) throw conflict()
    const old=await inventory(dest,true)
    const prior=config.copies.find(c=>samePath(c.path,dest))
    if (old.files.length && prior?.hash!==old.hash) throw conflict()
    const live=await inventory(source)
    const backup=join(dest,'.session-board-backup-'+randomUUID())
    const moved=[],copied=[]
    try {
      if (old.files.length) await mkdir(backup,{mode:0o700})
      for (const name of old.files) {
        await rename(join(dest,name),join(backup,name))
        moved.push(name)
      }
      for(const name of live.files) {
        await copyFile(join(source,name),join(dest,name),constants.COPYFILE_EXCL)
        copied.push(name)
      }
      if ((await inventory(dest,true)).hash!==live.hash || (await inventory(source)).hash!==live.hash) throw conflict()
      const copies=config.copies.filter(item=>!samePath(item.path,source) && !samePath(item.path,dest))
      copies.push({path:source,hash:live.hash})
      // The shared pointer is committed last. The active source is never removed.
      await writeState(root,'storage.state',{path:dest,copies})
      return dest
    } catch(error) {
      for(const name of copied) await unlink(join(dest,name)).catch(()=>{})
      for(const name of moved) await rename(join(backup,name),join(dest,name)).catch(()=>{})
      if (old.files.length) await rmdir(backup).catch(()=>{})
      throw error
    }
  })
}

// Only run when the person clicks Browse. The path is data, never shell code.
const picker=String.raw`
[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.Application]::EnableVisualStyles()
$dialog=New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.SelectedPath=$env:BOARD_FOLDER
$owner=New-Object System.Windows.Forms.Form
$owner.TopMost=$true
try {
  if ($dialog.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::Write($dialog.SelectedPath)
  }
} finally {$dialog.Dispose(); $owner.Dispose()}
`
export async function browseFolder(dir) {
  if(process.platform!=='win32') return ''
  const exe=join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
  const {stdout}=await promisify(execFile)(exe,['-NoProfile','-NonInteractive','-STA','-Command',picker],
    {windowsHide:true,encoding:'utf8',timeout:120000,env:{...process.env,BOARD_FOLDER:dir}})
  return stdout.trim()
}
