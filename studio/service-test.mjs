import {create} from './model.mjs'
import {serviceFiles} from './engine.mjs'
import {build} from 'esbuild'
import {mkdtempSync,writeFileSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync,spawn} from 'node:child_process'
import assert from 'node:assert/strict'
const dir=mkdtempSync(join(tmpdir(),'akki-studio-'))
const js=await build({entryPoints:['engine.mjs'],bundle:true,write:false,minify:true,format:'esm'})
const mod=await import('data:text/javascript,'+encodeURIComponent(js.outputFiles[0].text))
for(const framework of ['Fastify','Express']){
 const g={...create('Commerce pipeline'),framework}
 const files=mod.serviceFiles(g)
 for(const [name,text] of Object.entries(files))writeFileSync(join(dir,name),text)
 const npm=process.platform==='win32'?'npm.cmd':'npm'
 execFileSync(npm,['install','--no-audit','--no-fund','--ignore-scripts'],{cwd:dir,shell:process.platform==='win32'})
 execFileSync(process.execPath,['--test','smoke.test.mjs'],{cwd:dir})
 const server=spawn(process.execPath,['server.mjs'],{cwd:dir,stdio:'inherit'})
 try{
  for(let i=0;i<40;i++){
   if(await fetch('http://127.0.0.1:3000/health').then(r=>r.ok).catch(()=>false))break
   await new Promise(r=>setTimeout(r,100))
  }
  assert.equal(server.exitCode,null)
  const request=input=>fetch('http://127.0.0.1:3000/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)})
  const result=await (await request({amount:18})).json()
  assert.equal(result.results.n7.cents,1800)
  assert.equal((await request({})).status,422)
  console.log(framework,'PASS /health, /run, invalid input')
 }finally{server.kill()}
}
