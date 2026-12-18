import test from 'node:test'
import assert from 'node:assert/strict'
import {create,patch,validate,edge} from './model.mjs'
import {run,serviceFiles,sizing} from './engine.mjs'
const example=()=>create('Commerce pipeline')
test('all templates validate',()=>{for(const x of ['Commerce pipeline','Event processing','Device telemetry','AI research','Blank canvas'])validate(create(x))})
test('fork and join, artifacts, rollback',async()=>{
 const g=example(),r=await run(g)
 assert.ok(r.ok);assert.equal(r.results.n7.cents,4200);assert.equal(r.artifacts.length,1)
 g.nodes[5].offline=true
 const failed=await run(g)
 assert.equal(failed.ok,false);assert.deepEqual(failed.state,{})
})
test('invalid proposals and cycles are rejected',()=>{
 assert.throws(()=>patch(example(),[{action:'connect',source:'n7',target:'n1'}]))
 assert.throws(()=>patch(example(),[{action:'edit',id:'n2',replicas:0}]))
})
test('branch and capacity',async()=>{
 const g=example()
 g.edges[0].field='ready'
 assert.equal((await run(g)).ok,false)
 assert.equal(sizing(g,900)[4].needed,6)
})
test('portable runtime',async()=>{
 const files=serviceFiles(example())
 const m=await import('data:text/javascript,'+encodeURIComponent(files['workflow.mjs']))
 assert.equal((await m.run(m.graph)).results.n7.cents,4200)
})
