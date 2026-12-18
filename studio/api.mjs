import {kinds,defaults} from './model.mjs'
export async function api(path='',method='GET',body,signal){
 const response=await fetch('/api/protected/'+path,{method,signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+localStorage.getItem('auth_token')},body:body===undefined?undefined:JSON.stringify(body)})
 if(response.status===401)throw Error('Sign in to AKKI and reopen Studio.')
 if(!response.ok)throw Error((await response.json().catch(()=>({}))).detail||'Service unavailable')
 return response.json()
}
export async function modelStatus(){
 const s=await api('studio-model')
 if(s.ready)return s.model+' · GPU '+s.gpu
 const progress=s.stage==='downloading'?' '+Math.floor(100*s.bytes/s.total)+'%':''
 const fallback=await api('gemma/host/status').catch(()=>null)
 return (fallback?.configured?'Gemma':'Offline')+' · Qwen '+s.stage+progress
}
const client=crypto.randomUUID()
export async function gemma(goal,signal){
 const result=await api('studio-model','POST',{goal},signal)
 if(result.ready!==false){
  if(!result.answer)throw Error('Empty Qwen response')
  return result.answer
 }
 if(goal.length>4500)throw Error('Context exceeds 4,500 characters. Narrow the selection or shorten the request.')
 const call=(op,data={})=>api('gemma/host/control','POST',{client,op,...data},signal)
 const stop=()=>api('gemma/host/control','POST',{client,op:'stop'}).catch(()=>{})
 signal.addEventListener('abort',stop,{once:true})
 try{
  let d=await call('chat',{goal,history:[]})
  while(d.busy){
   await new Promise(r=>setTimeout(r,550))
   d={...d,...await call('poll',{version:d.version})}
  }
  if(!d.answer||d.status!=='Chat complete')throw Error(d.status||'No model response')
  if(d.finishReason==='length')throw Error('Model response truncated. Request a smaller change.')
  return d.answer
 }finally{signal.removeEventListener('abort',stop)}
}
export function prompt(g,id,role,question,mode){
 const node=g.nodes.find(n=>n.id===id)
 const system=mode==='Edit graph'?[
 'Return ONLY a JSON array of minimal operations. Use double quotes. Never output Markdown. Example [{"action":"edit","id":"n1","replicas":4}].',
 'edit uses an existing id. Other actions: add (new id,kind,name), remove (id), connect or disconnect (source,target IDs), framework (value Express or Fastify). No cycles.',
 'Editable: name,stack,replicas(integer),rate,price,required and produces (string arrays),detail,op,config. Kinds '+Object.keys(kinds)+'. Ops with example configs '+JSON.stringify(defaults)
 ].join('\n'):mode==='Generate file'?'Generate the requested implementation for the selected system. Return only source code.':'Review the design. Give specific actionable findings with node names. Distinguish estimates from measurements.'
 const head=[system,'Role '+role+' '+(g.agents[role]||'').slice(0,260),'Task: '+question,'Framework '+g.framework,'Selected '+JSON.stringify(node||null).slice(0,650),
 'Project context '+g.context.slice(0,400),'Memory '+g.memory.slice(0,350),
 'Nodes (ID, name, kind, operation, replicas, stack) and links:'].join('\n')
 const graph=JSON.stringify([g.nodes.map(n=>[n.id,n.name,n.kind,n.op,n.replicas,n.stack]),g.edges.map(e=>[e.source,e.target])])
 return head+'\n'+graph.slice(0,Math.max(0,4440-head.length))+(graph.length+head.length>4440?' (partial)':'')
}
