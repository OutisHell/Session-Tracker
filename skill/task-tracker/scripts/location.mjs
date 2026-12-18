import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'

export const configRoot=join(homedir(),'.orca-task-tracker')
export const defaultPath=(root=configRoot)=>join(root,'tasks')
export const samePath=(a,b)=>relative(resolve(a),resolve(b))===''
export function readLocation(root=configRoot) {
  let source
  try {source=readFileSync(join(root,'storage.state'),'utf8')}
  catch (e) {if (e.code==='ENOENT') return {path:defaultPath(root),copies:[]};throw e}
  const value=JSON.parse(source)
  if (typeof value?.path!=='string' || !isAbsolute(value.path) || !Array.isArray(value.copies))
    throw new Error('Invalid task storage configuration')
  return value
}
export const currentPath=(root=configRoot)=>readLocation(root).path
