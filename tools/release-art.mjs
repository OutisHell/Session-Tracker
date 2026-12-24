// Keep full-window screenshots as source assets. The offline generator only
// renders the icon, the wide board, and a cover based on the actual Orca window.
import {createRequire} from 'node:module'
import {mkdir, mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {resolve, join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {prepareGallery} from './gallery-fixture.mjs'

if (process.argv[2]==='--prepare') {
  if (!process.argv[3]) throw new Error('Specify a new directory for the gallery panel.')
  await prepareGallery(resolve(process.argv[3]))
  process.exit(0)
}

const {chromium}=createRequire(import.meta.url)('playwright')
const output=fileURLToPath(new URL('../assets/',import.meta.url))
await mkdir(output,{recursive:true})
const mark=`<svg viewBox="0 0 128 128" xmlns="http://www.w3.org/2000/svg">
<defs><linearGradient x1="0" y1="0" x2="0.75" y2="1" id="base"><stop stop-color="#8D83FF"/><stop offset=".58" stop-color="#6155DB"/><stop offset="1" stop-color="#4435BD"/></linearGradient></defs>
<rect x="0" y="0" width="128" height="128" rx="29" fill="url(#base)"/>
<rect x="1" y="1" width="126" height="126" rx="28" fill="none" stroke="#FFF" stroke-opacity=".16" stroke-width="2"/>
<rect x="23" y="26" width="34" height="76" rx="9" fill="#F7F6FF"/>
<rect x="68" y="26" width="37" height="31" rx="9" fill="#BDB7FF"/>
<rect x="68" y="68" width="37" height="34" rx="9" fill="#72F2C5"/>
<path d="m77.5 85 6 6 12-13" fill="none" stroke="#183B51" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`

const desktop=await readFile(join(output,'list.png'))
if (desktop.readUInt32BE(16)*10!==desktop.readUInt32BE(20)*16)
  throw new Error('Use a full 16:10 Orca window for the compact list capture.')
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined})
const staging=await mkdtemp(join(tmpdir(),'session-tracker-art-'))
try {
  const canvas=await browser.newPage({viewport:{width:512,height:512}})
  await canvas.setContent('<style>*{margin:0}svg{display:block;width:100%}</style>'+mark)
  await canvas.screenshot({path:join(output,'icon.png'),omitBackground:true})
  const folder=join(staging,'panel')
  await prepareGallery(folder)
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e))
  await page.goto(pathToFileURL(join(folder,'ui/board.html')).href)
  await page.locator('html[lang="en"] [data-id="sample-8"]').waitFor({timeout:5000})
  await page.evaluate(()=>document.fonts.ready)
  if (errors.length) throw errors[0]
  await page.screenshot({path:join(output,'board.png')})

  // Show the entire window, with the right-hand third aligned to the callout.
  await canvas.setViewportSize({width:1600,height:1000})
  await canvas.setContent(`<!doctype html><style>
    *{box-sizing:border-box}
    body{margin:0;color:white;font-family:"Segoe UI",sans-serif;background:
      radial-gradient(ellipse at 88% 17%,#514492 0%,transparent 58%),
      linear-gradient(125deg,#191934,#2c2959);height:100vh}
    header{height:120px;width:1344px;margin:auto;display:flex;align-items:center;gap:22px}
    header svg{width:70px;filter:drop-shadow(0 6px 14px #10103455)}
    h1{margin:0;font-size:54px;line-height:1.1;font-weight:680;letter-spacing:-2.4px}
    p{margin:0 0 0 auto;display:flex;align-items:center;gap:17px;color:#f2f0ff;
      font-size:32px;font-weight:500;letter-spacing:-.7px}
    p svg{width:37px;height:37px;color:#a6f6d9}
    main{margin:auto;position:relative;width:1344px;height:840px;box-shadow:0 14px 35px #100e326b;
      border-radius:16px;outline:1px solid #ffffff50}
    img{width:100%;display:block;border-radius:inherit}
    main::after{content:"";position:absolute;right:-3px;top:29px;bottom:19px;width:33.19%;
      border:3px solid #96efd3;border-radius:10px;box-shadow:0 0 18px #5ecdad44}
  </style>
  <header>${mark}<h1>Session Tracker</h1><p>In your Orca sidebar
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5">
      <path d="M4 6h9q9 0 9 9v12m-7-7 7 7 7-7"/>
    </svg></p></header>
  <main><img alt="" src="data:image/png;base64,${desktop.toString('base64')}"></main>`)
  await canvas.evaluate(async()=>{await document.fonts.ready;await document.images[0].decode()})
  await canvas.screenshot({path:join(output,'cover.png')})
} finally {
  await browser.close()
  await rm(staging,{recursive:true,force:true})
}
