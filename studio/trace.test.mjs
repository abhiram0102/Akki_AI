import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {analyze,dependencies} from './repository.mjs'
import {callIndex,plan,reachable} from './trace.mjs'

const path='backend/services/brain_discovery.py'
const files={[path]:readFileSync(new URL('../'+path,import.meta.url),'utf8')}
const g=callIndex({[path]:dependencies(analyze(path,files[path]),files)})
const id=name=>path+':'+name

test('AKKI discovery graph identifies real branches and one entry',()=>{
 const root=id('discover_structure')
 assert.equal(g.nodes.get(root).next.size,5)
 const all=reachable(g.nodes,[root])
 assert.ok(all.has(id('_candidate_delimiters')))
 assert.deepEqual(plan(g,all,[],false).steps,[['backend.services.brain_discovery','discover_structure']])
})
test('multiple entry points, fork, ordered join and cycle validation',()=>{
 const ids=['discover_delimiters','separate','split_sentences','_spans_for'].map(id)
 const selected=new Set(ids)
 const wire=(a,b)=>({source:ids[a],target:ids[b]})
 const edges=[wire(0,1),wire(0,2),wire(2,3),wire(1,3)]
 assert.deepEqual(plan(g,selected,edges,true).edges,[[0,1],[0,2],[2,3],[1,3]])
 assert.throws(()=>plan(g,selected,[...edges,wire(3,0)],true))
 assert.equal(plan(g,new Set([id('discover_delimiters'),id('split_sentences')]),[],false).steps.length,2)
})
