import {readFile,writeFile} from 'node:fs/promises'
import {resolve,relative,sep} from 'node:path'
import {initialProfile,revise,begin,advance,allowedFiles,verification} from './agent.mjs'
const [goal,...paths]=process.argv.slice(2)
if(!goal)throw Error('Supply a goal followed by project-relative source paths')
const files={}
for(const path of paths){
 const key=relative(process.cwd(),resolve(path)).split(sep).join('/')
 if(key.startsWith('../')||!Object.keys(allowedFiles({[key]:''})).length)throw Error('Invalid source selection')
 files[key]=await readFile(path,'utf8')
}
const root='http://127.0.0.1:8787'
async function post(path,body,signal){
 const response=await fetch(root+'/api/protected/'+path,{method:'POST',signal,headers:{Origin:root,'Sec-Fetch-Site':'same-origin','Content-Type':'application/json'},body:JSON.stringify(body)})
 if(!response.ok)throw Error(response.status+' '+(await response.text()).slice(0,150))
 return response.json()
}
const profile=revise([],{...initialProfile,budget:20})[0]
const run={...begin(profile,goal,paths[0]||'',[]),auto:true}
const signal=AbortSignal.timeout(600000)
const result=await advance(run,files,(goal,s)=>post('studio-model',{goal},s),signal,async r=>{
 if(r.events.length===r.calls&&r.calls){
  const e=r.events.at(-1)
  console.log(e.id,e.kind,e.path||'',e.text.slice(0,220))
 }
 return r
},(payload,s)=>post('python-studio',payload,s))
console.log(result.status,verification(result))
if(process.env.STUDIO_REPORT)await writeFile(process.env.STUDIO_REPORT,JSON.stringify(result,null,2),{flag:'wx'})
if(result.status!=='For review'||verification(result)!=='Passed')process.exitCode=1
