import test from 'node:test'
import assert from 'node:assert/strict'
import {analyze,dependencies,flatten,renamePlan,readRepo,pack,validate,encodeProject} from './repository.mjs'

export const fixture={
 'metrics/__init__.py':'',
 'metrics/scale.py':"from pathlib import Path\n\ndef scale(state):\n    factor = Path('assets/scale.bin').read_bytes()[1]\n    return {'value': state['n'] * factor}\n",
 'metrics/report.py':"from .scale import scale\n\ndef report(state):\n    return {'total': state['value']+1}\n\ndef full(state):\n    return report(scale(state))\n",
 'assets/scale.bin':new Uint8Array([0,7,255,90]),
 'test_calc.py':"from metrics.report import full\n\ndef test_total():\n    assert full({'n':6}) == {'total':43}\n",
 'web/summary.ts':"export function format(amount: number) {return String(amount)}"
}
test('ZIP preserves folders and bytes',async()=>{
 const archive=pack(fixture)
 const result=await readRepo([{name:'project.zip',size:archive.length,arrayBuffer:async()=>archive.buffer.slice(archive.byteOffset,archive.byteOffset+archive.byteLength)}])
 assert.deepEqual({...result},fixture)
 assert.equal(encodeProject(result).binary['assets/scale.bin'],'AAf/Wg==')
})
test('relative import and direct calls rename together',()=>{
 const index=Object.fromEntries(Object.entries(fixture).map(([p,t])=>[p,dependencies(analyze(p,t),fixture)]))
 const fn=index['metrics/scale.py'].children.find(n=>n.kind==='function')
 const plan=renamePlan(index,fixture,fn,'convert')
 assert.match(plan['metrics/scale.py'],/def convert/)
 assert.match(plan['metrics/report.py'],/from \.scale import convert/)
 assert.match(plan['metrics/report.py'],/report\(convert\(state\)\)/)
 assert.ok(flatten(index['web/summary.ts']).some(n=>n.kind==='call'&&n.name==='String'))
})
test('reject unsafe paths',()=>{
 for(const path of ['../app.py','/etc/hosts','a\\b','a/../b','C:/a','__proto__'])assert.throws(()=>validate(path))
})
import {connections} from './connections.mjs'
test('new imports, changed routes and removed targets update evidence on cached nodes',async()=>{
 const upload=async(name,source)=>readRepo([{name,arrayBuffer:async()=>new TextEncoder().encode(source).buffer}])
 const files=await upload('jobs/start.py','from helper import send')
 const first=analyze('jobs/start.py',files['jobs/start.py'])
 function edges(){
  const index=Object.fromEntries(Object.entries(files).map(([p,v])=>[p,dependencies(p==='jobs/start.py'?first:analyze(p,v),files)]))
  return connections(files,index)
 }
 assert.equal(edges().length,0)
 Object.assign(files,await upload('jobs/helper.py','def send():\n    requests.post("/submit")'))
 assert.equal(edges()[0].to,'jobs/helper.py')
 files['service.py']='@app.post("/submit")\ndef receive(): pass'
 assert.equal(edges().find(e=>e.type==='route match').node.line,2)
 files['other.py']=files['service.py']
 assert.equal(edges().length,1)
 delete files['other.py']
 files['service.py']=files['service.py'].replace('post','get')
 assert.equal(edges().length,1)
 delete files['jobs/helper.py']
 assert.equal(edges().length,0)
 assert.equal(first.children[0].target,undefined)
})
test('JS imports and literal requests resolve without scanning comments',()=>{
 const files={'web.jsx':"import './style.css'; fetch('/ping')",'style.css':'','api.py':'@app.get("/ping")\ndef ping(): pass','docs.py':'# requests.get("/ping")'}
 const idx=Object.fromEntries(Object.keys(files).map(p=>[p,dependencies(analyze(p,files[p]),files)]))
 assert.deepEqual(connections(files,idx).map(e=>e.to),['style.css','api.py'])
})
import {sourceFlow} from './sourceFlow.mjs'
test('follow HTTP through a Python generator into an imported service and back to a Vite parser',()=>{
 const files={
  'vite.config.js':'"@": path.resolve(import.meta.dirname, "web", "src"),',
  'web/src/page.js':"import {decode} from '@/stream'; async function send(){const r=await fetch('/events',{method:'POST'});return decode(r)}",
  'web/src/stream.js':'export function decode(r){return r.body}',
  'api.py':'@app.post("/events")\nasync def events():\n    from services import data\n    def gen():\n        yield data.read()\n    return gen()',
  'services/data.py':'def read(): return 42'
 }
 const idx=Object.fromEntries(Object.keys(files).map(p=>[p,dependencies(analyze(p,files[p]),files)]))
 const [route]=sourceFlow(files,idx).routes
 assert.equal(route.caller.calls[0].callee.node.path,'web/src/stream.js')
 const gen=route.callee.calls[0].callee
 assert.equal(gen.outputs[0].kind,'yield')
 assert.equal(gen.calls[0].callee.node.path,'services/data.py')
 assert.equal(gen.calls[0].callee.incoming[0].caller,gen)
})
test('bare yield is legal, malformed syntax still produces a warning',()=>{
 for(const tail of ['\n','\r\n',' # pause\n'])assert.equal(analyze('gen.py','def gen():\n    yield'+tail).warning,undefined)
 assert.ok(analyze('bad.py','def gen():\n    yield (\n').warning)
})

test('folder selection preserves nested paths and falls back before reading oversized dependencies',async()=>{
 const {folderSelection,startFile}=await import('./repository.mjs')
 const main={webkitRelativePath:'Demo/src/main.py',size:4,arrayBuffer:async()=>new TextEncoder().encode('pass').buffer}
 const asset={webkitRelativePath:'Demo/photo.png',size:10}
 const large={webkitRelativePath:'Demo/node_modules/lib.js',size:134217728}
 assert.deepEqual(folderSelection([main,asset],false).entries,[main,asset])
 assert.throws(()=>folderSelection([asset],true),/Uncheck/)
 const {entries,reason}=folderSelection([large,main],false)
 assert.match(reason,/limits/)
 const files=await readRepo(entries,true)
 assert.deepEqual({...files},{'src/main.py':'pass'})
 assert.equal(startFile(files),'src/main.py')
 await assert.rejects(readRepo([asset],true),/photo.png/)
})

test('directory picker and batched drops retain nested files',async()=>{
 const {collectFolder}=await import('./folder.mjs')
 const file={name:'main.py',size:4,arrayBuffer:async()=>new TextEncoder().encode('pass').buffer}
 const nested={name:'src',kind:'directory',values:async function*(){yield {name:file.name,getFile:async()=>file}}}
 const root={name:'Demo',kind:'directory',values:async function*(){yield nested}}
 assert.deepEqual({...await readRepo(await collectFolder(root),true)},{'src/main.py':'pass'})
 const batches=[[{name:'main.py',file:cb=>cb(file)}],[nested],[]]
 const drop={name:'Drop',isDirectory:true,createReader:()=>({readEntries:cb=>cb(batches.shift())})}
 assert.deepEqual({...await readRepo(await collectFolder(drop),true)},{'main.py':'pass','src/main.py':'pass'})
 await assert.rejects(collectFolder({...root,values:async function*(){}}),/contains no matching files/)
})


test('large folder skips dependency traversal, filters oversized assets and supports cancellation',async()=>{
 const {collectFolder}=await import('./folder.mjs')
 const skipped=new Set()
 const root={kind:'directory',name:'App',values:async function*(){
  yield {kind:'directory',name:'node_modules',values:async function*(){assert.fail('entered dependencies')}}
  yield {name:'video.mp4',getFile:async()=>({name:'video.mp4',size:150000000})}
  for(let i=0;i<500;i++)yield {name:i+'.py',getFile:async()=>({name:i+'.py',size:4,arrayBuffer:async()=>new TextEncoder().encode('pass').buffer})}
 }}
 const list=await collectFolder(root,undefined,{skipped})
 assert.equal(list.length,500)
 assert.ok(skipped.has('node_modules'))
 assert.equal((await readRepo(list,true))['499.py'],'pass')
 const controller=new AbortController()
 await assert.rejects(collectFolder(root,()=>controller.abort(),{signal:controller.signal}),{name:'AbortError'})
})
import {detect,languageOptions} from './languages.mjs'
test('multi-language syntax trees retain real method bodies and nested calls',()=>{
 for(const [path,source] of Object.entries({
  'Main.java':'class Main { static int total(){return compute();} }',
  'main.cpp':'int total(){return compute();}',
  'main.c':'int total(){return compute();}',
  'main.go':'package main\nfunc total() int {return compute()}\n',
  'main.rs':'fn total()->i32{compute()}',
  'main.php':'<?php function total(){return compute();}'
 })){
  const fn=flatten(analyze(path,source)).find(n=>n.kind==='function'&&n.name==='total')
  assert.ok(fn,path)
  assert.ok(flatten(fn).some(n=>n.kind==='call'&&n.name==='compute'),path)
  assert.match(source.slice(fn.from,fn.to),/compute/)
 }
})
test('highlighting is separate from runtime capability',async()=>{
 assert.ok(languageOptions.length>100)
 for(const name of ['main.java','lib.ts','main.go','script.rb','util.cpp','app.php','data.sql','view.jsx','main.rs','main.py']){
  const {desc}=detect(name)
  assert.ok(await desc.load(),name)
 }
 assert.equal(detect('foo.unknown','Python').runner,undefined)
 assert.equal(detect('foo.rs').runner,undefined)
})
