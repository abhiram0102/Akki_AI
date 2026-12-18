import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {step,begin,initialProfile,revise,replacement,event,allowedFiles,decision,prompt,sandboxRequest} from './agent.mjs'
import {fingerprint} from './agentStore.mjs'

const path='studio/agent.mjs'
const sources={[path]:readFileSync(new URL('./agent.mjs',import.meta.url),'utf8')}
const profile=revise([],initialProfile)[0]
const run=begin(profile,'Inspect tool policy',path,['Preserve history'])
const action=(tool,args)=>({tool,args,purpose:tool,plan:['Inspect tool policy']})

test('versioned profile and notes stay pinned when the next revision changes',()=>{
 const versions=revise([profile],{...profile,tools:['read']})
 assert.equal(versions[1].version,2)
 assert.equal(run.profile.version,1)
 assert.match(prompt(run,sources),/Preserve history/)
 assert.throws(()=>decision(JSON.stringify(action('run',{path})),{...run,profile:versions[1]}),/not enabled/)
 assert.throws(()=>revise([],{...profile,budget:0}))
})
test('source evidence required and report references validated',()=>{
 const r=step(run,action('search',{query:'function revise'}),sources)
 assert.match(r.events[0].text,/agent.mjs:\d+/)
 const report=evidence=>step(r,action('finish',{answer:'Found',evidence}),sources)
 assert.throws(()=>report([99]))
 assert.equal(report([1]).status,'For review')
})
test('changes require approval, exact text, reinspection and a fresh proposal',()=>{
 const d=action('patch',{path,before:'function revise(',after:'function updateProfile('})
 assert.throws(()=>step(run,d,sources))
 const read=step(run,action('read',{path}),sources)
 const proposed=step(read,d,sources)
 assert.equal(proposed.status,'Approval')
 assert.match(sources[path],/function revise/)
 const next={[path]:replacement(d,sources)}
 assert.throws(()=>replacement(d,next))
 const applied=event(read,'patch','Approved',{...d.args,evidence:true})
 assert.throws(()=>step(applied,d,next),/current version/)
 assert.throws(()=>step(applied,action('finish',{answer:'Changed',evidence:[2]}),next))
 const reread=step(applied,action('read',{path}),next)
 assert.match(reread.events.at(-1).text,/updateProfile/)
})
test('restricted paths and binary content excluded from sandbox requests',()=>{
 const files=allowedFiles({...sources,'.env.local':'private','a/id_rsa':'private','data.bin':new Uint8Array(4)})
 assert.deepEqual(files,sources)
 const d=action('run',{path})
 assert.equal(step(run,d,files).status,'Approval')
 assert.deepEqual(sandboxRequest(d,files).files,sources)
})
test('draft hashes detect source changes and ignore insertion order',async()=>{
 assert.equal(await fingerprint({...sources,other:''}),await fingerprint({other:'',...sources}))
 assert.notEqual(await fingerprint(sources),await fingerprint({...sources,other:''}))
})
test('repeated reads without new evidence require a different decision or feedback',()=>{
 const d=action('read',{path})
 const first=step(run,d,sources)
 assert.throws(()=>step(first,d,sources),/Duplicate/)
 const retry=step(event(first,'rejected','Duplicate'),d,sources)
 assert.equal(retry.status,'Needs input')
 assert.equal(step(event(retry,'feedback','Check once more'),d,sources).events.at(-1).kind,'read')
})
test('LangGraph resumes an exhausted checkpoint without issuing another request',async()=>{
 const {advance}=await import('./agent.mjs')
 const stopped=await advance({...run,calls:profile.budget},sources,()=>assert.fail('budget exceeded'),new AbortController().signal,async r=>r)
 assert.equal(stopped.status,'Budget reached')
})

test('public queries pause for review even in automatic mode and discard extra fields',()=>{
 const request=step({...run,auto:true},action('research',{provider:'pypi',query:'pytest',source:sources}),sources)
 assert.equal(request.status,'Approval')
 assert.deepEqual(request.pending.args,{provider:'pypi',query:'pytest'})
 assert.throws(()=>step(run,action('research',{provider:'file',query:'pytest'}),sources))
})
test('new files are isolated and cannot replace secrets, binaries or existing sources',async()=>{
 const {stageAction,verification}=await import('./agent.mjs')
 const r={...run,auto:true,excluded:['asset.txt']}
 const propose=p=>step(r,action('create',{path:p,content:sources[path]}),sources)
 for(const p of [path,'asset.txt','a/../b','.env','/.git/config','key.pem'])assert.throws(()=>propose(p))
 const staged=await stageAction(propose('lib/agent.mjs'),sources)
 assert.equal(staged.staged['lib/agent.mjs'],sources[path])
 assert.equal(verification(staged),'Untested')
 assert.equal(Object.keys(sources).length,1)
 assert.throws(()=>step(staged,action('finish',{answer:'done',evidence:[1]}),sources),/Untested/)
})
test('an unrelated passing check cannot erase a failure and new edits invalidate results',async()=>{
 const {verification}=await import('./agent.mjs')
 const fail=event(run,'pytest','failed',{passed:false,checkKey:'suite'})
 const other=event(fail,'run','ok',{passed:true,checkKey:'script'})
 assert.equal(verification(other),'Failed check needs rerun')
 const green=event(other,'pytest','ok',{passed:true,checkKey:'suite'})
 assert.equal(verification(green),'Passed')
 assert.equal(verification(event(green,'patch','edited')),'Untested')
 assert.equal(sandboxRequest(action('pytest',{path:'backend/tests/test_brain_stats_math.py'}),sources).module,'backend/tests/test_brain_stats_math.py')
})
test('specialists stay inside parent permissions and memory clears without replay',async()=>{
 const {collectMemory,specialistProfile}=await import('./agent.mjs')
 const parent={...run,auto:true}
 assert.ok(specialistProfile(parent,'tester').tools.includes('pytest'))
 assert.ok(!specialistProfile(parent,'reviewer').tools.includes('pytest'))
 assert.ok(!specialistProfile(parent,'architect').tools.includes('delegate'))
 assert.ok(!specialistProfile(run,'tester').tools.includes('run'))
 assert.throws(()=>step(run,action('delegate',{role:'unknown',goal:'Review'}),sources))
 const specialist={...run,role:'architect'}
 const next=event(run,'delegate','Reviewed',{specialist,evidence:true})
 const memory=collectMemory({},run,next)
 assert.equal(memory.architect.length,1)
 assert.equal(memory.reviewer,undefined)
 assert.deepEqual(collectMemory({},next,next),{})
})
test('navigation needs approval, rejects insecure addresses and isolates public arguments',()=>{
 const review=step({...run,auto:true},action('browse',{op:'open',url:'https://docs.python.org/',source:sources,find:'ceil'}),sources)
 assert.equal(review.status,'Approval')
 assert.deepEqual(review.pending.args,{op:'open',url:'https://docs.python.org/',find:'ceil'})
 for(const url of ['file:///private','http://localhost','https://user:pass@example.com/'])assert.throws(()=>step(run,action('browse',{url}),sources))
 assert.throws(()=>step(run,action('browse',{op:'observe'}),sources))
})
test('inspection-only goals prohibit writes even when automatic execution is enabled',()=>{
 const locked={...begin(profile,'Inspect with no code changes',path,[]),auto:true}
 assert.equal(locked.inspect,true)
 for(const tool of ['patch','create'])assert.throws(()=>step(locked,action(tool,{path}),sources),/inspection/)
 assert.equal(step(locked,action('read',{path}),sources).events.length,1)
})
test('compaction preserves the latest observation and drops unrelated old source',async()=>{
 const {contextEvents}=await import('./agent.mjs')
 let r=event(run,'read','obsolete text',{path:'discard',evidence:true})
 for(let i=0;i<10;i++)r=event(r,'read',sources[path],{path,evidence:true})
 r=event(r,'feedback','Check the return value')
 const packet=JSON.stringify(contextEvents(r))
 assert.ok(packet.length<=4600)
 assert.ok(!packet.includes('obsolete text'))
 assert.match(packet,/Check the return value/)
})
