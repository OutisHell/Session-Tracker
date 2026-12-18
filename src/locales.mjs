import { readFileSync } from 'node:fs'
import { languageCode } from '../skill/task-tracker/scripts/languages.mjs'

const manifest=JSON.parse(readFileSync(new URL('../orca-plugin.json',import.meta.url),'utf8'))
const setting=manifest.contributes.settings.find(s=>s.key==='language')
const options=setting.enum.map((code,i)=>[code,setting.enumLabels[i]])
const cache=new Map()

export function boardLocale(language) {
  const code=languageCode(language)
  if (cache.has(code)) return cache.get(code)
  let messages={}
  if (code!=='ko') {
    try { messages=JSON.parse(readFileSync(new URL('../locales/'+code+'.json',import.meta.url),'utf8')) }
    catch { return boardLocale('ko') }
  }
  const pack={code,options,messages,dir:code==='ar'?'rtl':'ltr'}
  cache.set(code,pack)
  return pack
}
