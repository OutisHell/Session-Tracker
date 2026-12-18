import { test, assert } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { boardLocale } from './locales.mjs'
import { summaryPrompt } from './summarize.mjs'
import { languages } from '../skill/task-tracker/scripts/languages.mjs'
import { policy } from '../skill/task-tracker/scripts/registry.mjs'

test('all language packs cover the same UI, preserve formatting tokens and target the corresponding summary language',()=>{
  const {options}=boardLocale('ko')
  assert.deepEqual(options.map(([code])=>code),Object.keys(languages))
  const tokens=x=>(x.replaceAll('오르카','Orca').match(/\{\d+\}|\$task-tracker|Codex|Orca|Session Tracker|~\/\.codex\/AGENTS\.md|README\.md/g)||[]).sort()
  const source=Object.keys(boardLocale('en').messages).sort()
  assert.ok(source.length>=260)
  for(const [code] of options){
    const pack=boardLocale(code)
    assert.equal(pack.code,code)
    assert.equal(pack.dir,code==='ar'?'rtl':'ltr')
    assert.equal(policy({language:code}).language,code)
    assert.ok(summaryPrompt(code).includes(languages[code]))
    if(code==='ko') continue
    assert.deepEqual(Object.keys(pack.messages).sort(),source)
    for (const [key,translation] of Object.entries(pack.messages)) {
      assert.ok(translation.trim() && !/[가-힣]/.test(translation),code+' '+key)
      assert.deepEqual(tokens(translation),tokens(key),code+' '+key)
    }
  }
  for(const file of ['board.js','manage.js','profiles.js','history.js','records.js','setup.js','board.html','../src/profiles.mjs','../src/storage.mjs']){
    const text=readFileSync(new URL('../ui/'+file,import.meta.url),'utf8')
    const pattern=file.endsWith('.html') ? /(?:>|(?:title|aria-label|placeholder)=")([^"<>]*[가-힣][^"<>]*)(?=<|")/g : /'([^'\n]*[가-힣][^'\n]*)'/g
    for(const [,key] of text.matchAll(pattern)) assert.ok(source.includes(key.trim()),file+' '+key)
  }
  for(const id of ['../secrets','__proto__','constructor',42,null]) assert.equal(boardLocale(id).code,'ko')
})
