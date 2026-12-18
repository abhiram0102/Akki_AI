// Portable workflow interpreter shared by Studio and the exported services.
export function engine(){
 const object=x=>x&&typeof x==='object'&&!Array.isArray(x)
 function check(ok,msg){if(!ok)throw Error(msg)}
 function order(g){
  const ids=new Set(g.nodes.map(n=>n.id))
  check(ids.size===g.nodes.length&&ids.size<=200,'Duplicate ID or more than 200 blocks')
  const pairs=new Set()
  for(const {source,target} of g.edges){
   check(ids.has(source)&&ids.has(target),'Missing endpoint')
   check(!pairs.has(source+'>'+target),'Duplicate connection')
   pairs.add(source+'>'+target)
  }
  const list=[]
  while(ids.size){
   const n=g.nodes.find(n=>ids.has(n.id)&&!g.edges.some(e=>e.target===n.id&&ids.has(e.source)))
   check(n,'Cycle found. Use a state block for feedback between runs.')
   ids.delete(n.id);list.push(n)
  }
  return list
 }
 async function run(g,{input=g.input,only,agent,step=()=>{},signal}={}){
  check(object(input),'Input must be a JSON object')
  const list=order(g).filter(n=>!only||only===n.id)
  check(list.length,'Add a block first')
  const state=structuredClone(g.state), outputs=new Map(),trace=[],artifacts=[]
  const started=performance.now()
  for(const n of list){
   if(signal?.aborted)throw Error('Stopped')
   const parents=only?[]:g.edges.filter(e=>e.target===n.id)
   const begin=performance.now()
   let value={},status='passed',error=''
   try{
    const active=parents.filter(e=>{
     const out=outputs.get(e.source)
     return out&&(!e.field||JSON.stringify(out[e.field])===JSON.stringify(e.equals))
    })
    if(parents.length&&!active.length){status='skipped';value=null}
    else{
     value=structuredClone(parents.length?Object.assign({},...active.map(e=>outputs.get(e.source))):input)
     check(!n.offline,'Unavailable by fault injection')
     const c=n.config
     for(const key of n.required)check(Object.hasOwn(value,key),'Missing input '+key)
     switch(n.op){
      case 'pass':break
      case 'set':value={...value,...c};break
      case 'map':value=Object.fromEntries(Object.entries(c).map(([to,from])=>{check(Object.hasOwn(value,from),'Missing '+from);return [to,value[from]]}));break
      case 'calculate':{
       const a=value[c.field], b=c.factor
       check(Number.isFinite(a)&&Number.isFinite(b)&&c.into,'Expected numeric field, factor and destination')
       value={...value,[c.into]:a*b};break
      }
      case 'assert':for(const [k,v] of Object.entries(c))check(JSON.stringify(value[k])===JSON.stringify(v),'Expected '+k+' = '+JSON.stringify(v));break
      case 'write':check(c.key,'State key required');state[c.key]=value;break
      case 'read':check(Object.hasOwn(state,c.key),'No state for '+c.key);value={...value,...state[c.key]};break
      case 'artifact':artifacts.push({name:n.id+'.json',content:JSON.stringify(value,null,2)});break
      case 'agent':check(agent,'Configure a Gemma agent adapter');value={...value,[c.into||'answer']:await agent(n,value)};break
      default:throw Error('Unknown operation')
     }
     for(const key of n.produces)check(Object.hasOwn(value,key),'Missing output '+key)
    }
   }catch(e){status='failed';value=null;error=e.message}
   outputs.set(n.id,value)
   const row={id:n.id,name:n.name,status,value,error,ms:performance.now()-begin}
   trace.push(row);await step(row)
  }
  const results=Object.fromEntries(list.filter(n=>only||!g.edges.some(e=>e.source===n.id)).map(n=>[n.id,outputs.get(n.id)]))
  const ok=trace.every(t=>t.status!=='failed')&&Object.values(results).some(Boolean)
  return {ok,trace,results,state:ok?state:g.state,artifacts:ok?artifacts:[],ms:performance.now()-started}
 }
 return {order,run}
}
export const {run,order}=engine()
export function sizing(g,rps){
 return order(g).map(n=>{
  const capacity=n.offline?0:n.rate*n.replicas
  return {id:n.id,name:n.name,capacity,load:capacity?rps/capacity:Infinity,
   needed:Math.ceil(rps/(n.rate*.75)),cost:n.price*n.replicas*730}
 })
}
export function serviceFiles(g){
 const fast=g.framework==='Fastify'
 const manifest={name:'akki-workflow',type:'module',private:true,scripts:{start:'node server.mjs',test:'node --test smoke.test.mjs'},dependencies:fast?{fastify:'^5.2.0'}:{express:'^5.1.0'}}
 const server=[
 fast?"import Fastify from 'fastify'; const app=Fastify()":"import express from 'express'; const app=express();app.use(express.json())",
 "import {run,graph} from './workflow.mjs'",
 "app.get('/health',()=>({ok:true}))".replace("()=>({ok:true})",fast?"()=>({ok:true})":"(_,res)=>res.json({ok:true})"),
 "app.post('/run',async(req,res)=>{const result=await run(graph,{input:req.body});res.status(result.ok?200:422).send(result)})",
 "app.listen({port:3000,host:'0.0.0.0'})"
 ].join('\n')
 const graph=JSON.stringify({nodes:g.nodes,edges:g.edges,input:g.input,state:{}})
 return {'package.json':JSON.stringify(manifest,null,2),'server.mjs':server,
 'workflow.mjs':'export const graph='+graph+'\nexport const {run}=('+engine.toString()+')()',
 'smoke.test.mjs':"import {graph,run} from './workflow.mjs';import assert from 'node:assert/strict';const result=await run(graph);assert.ok(result.ok,JSON.stringify(result.trace))",
 'Dockerfile':'FROM node:22-alpine\nWORKDIR /app\nCOPY package.json ./\nRUN npm install --omit=dev\nCOPY *.mjs ./\nUSER node\nEXPOSE 3000\nCMD ["node","server.mjs"]',
 'README.md':'# AKKI workflow\n\nNode 22. Run npm install, npm test, npm start. POST a JSON object to /run on port 3000. GET /health for readiness.\n\nRuns the declarative operations in one process. State is per request. Connect persistent storage and supply an agent callback for agent nodes. Infrastructure labels are design metadata. Add authentication, rate limits and secret management before deployment.\n'}
}
