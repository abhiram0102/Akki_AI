import dagre from '@dagrejs/dagre'
import {order} from './engine.mjs'
export const kinds={
 Source:['Webhook','pass','#64dce3'], Gateway:['HTTP','pass','#89acf9'], Service:['Node.js','set','#9b9bff'], Database:['PostgreSQL','write','#61ceb3'], Cache:['Redis','read','#ff967c'], Queue:['Kafka','pass','#f5c37e'], Agent:['Gemma 4','agent','#ca97f3'], Test:['Contract','assert','#7ed4a1'], Artifact:['JSON','artifact','#56cced'], Transform:['Function','calculate','#f392bf'], Custom:['Custom','pass','#a8bad3']
}
export const defaults={pass:{},set:{status:'accepted'},map:{id:'id'},calculate:{field:'amount',factor:100,into:'cents'},write:{key:'record'},read:{key:'record'},assert:{status:'accepted'},agent:{instruction:'Summarize this record.',into:'summary'},artifact:{}}
export const uid=()=>crypto.randomUUID().slice(0,8)
export const block=(kind,i=0,id=uid())=>{
 const [stack,op]=kinds[kind]
 return {id,name:kind,kind,stack,op,config:{...defaults[op]},required:[],produces:[],position:{x:i*260,y:0},rate:600,replicas:2,price:.08,offline:false,detail:'',agent:'Architect'}
}
export const edge=(source,target)=>({id:uid(),source,target,field:'',equals:true,protocol:'JSON'})
export function layout(g,vertical=g.vertical??(globalThis.innerWidth<1450)){
 const d=new dagre.graphlib.Graph().setGraph({rankdir:vertical?'TB':'LR',nodesep:65,ranksep:vertical?48:78,marginx:30,marginy:40}).setDefaultEdgeLabel(()=>({}))
 for(const n of g.nodes)d.setNode(n.id,{width:vertical?232:205,height:vertical?80:122})
 for(const e of g.edges)d.setEdge(e.source,e.target)
 dagre.layout(d)
 return {...g,vertical,nodes:g.nodes.map(n=>({...n,position:{x:d.node(n.id).x-102,y:d.node(n.id).y-55}}))}
}
export const templates={
 'Commerce pipeline':[['Source','Checkout'],['Gateway','Order API'],['Transform','Price engine'],['Service','Fulfilment'],['Database','Orders'],['Test','Verify order'],['Artifact','Receipt']],
 'Event processing':[['Source','Event stream'],['Queue','Event buffer'],['Service','Enrichment'],['Database','Event store'],['Artifact','Report']],
 'AI research':[['Source','Brief'],['Agent','Researcher'],['Agent','Reviewer'],['Artifact','Research notes']],
 'Device telemetry':[['Source','Sensor'],['Gateway','Ingestion'],['Transform','Normalize'],['Database','Time series'],['Artifact','Snapshot']],
 'Blank canvas':[]
}
export function create(name){
 const nodes=templates[name].map(([kind,title],i)=>({...block(kind,i,'n'+(i+1)),name:title}))
 let pairs=nodes.slice(1).map((_,i)=>[i,i+1])
 if(name==='Commerce pipeline'){
  pairs=[[0,1],[1,2],[1,3],[2,4],[3,5],[4,6],[5,6]]
  nodes[2].required=['amount'];nodes[2].produces=['cents'];nodes[2].rate=240
  nodes[4].config={key:'lastOrder'};nodes[4].rate=200
  nodes[5].required=['status'];nodes[6].required=['status','cents']
 }
 if(name==='AI research'){nodes[2].agent='Reviewer';nodes[2].config={instruction:'Critique the summary and flag unsupported claims.',into:'review'}}
 return layout({name:nodes.length?name:'Untitled system',framework:'Fastify',nodes,edges:pairs.map(([a,b])=>edge(nodes[a].id,nodes[b].id)),
 input:name==='AI research'?{topic:'Evaluate event streaming for order processing'}:{id:'AK-248',amount:42},state:{},memory:'',context:'',files:[],runs:[],agents:{Architect:'Design a reliable, testable system.',Reviewer:'Check contracts, failure paths and operational risks.'}})
}
const valid=(x,msg)=>{if(!x)throw Error(msg)}
const object=x=>x&&typeof x==='object'&&!Array.isArray(x)
const str=x=>typeof x==='string'
export function validate(g){
 valid(object(g)&&str(g.name)&&['Fastify','Express'].includes(g.framework)&&Array.isArray(g.nodes)&&Array.isArray(g.edges),'Invalid project')
 for(const n of g.nodes){
  valid(/^[a-zA-Z0-9_-]{1,64}$/.test(n.id)&&str(n.id)&&!Object.hasOwn(Object.prototype,n.id)&&Object.hasOwn(kinds,n.kind)&&Object.hasOwn(defaults,n.op),'Invalid type or ID')
  valid([n.name,n.stack,n.detail,n.agent].every(str)&&n.name.trim()&&object(n.config)&&typeof n.offline==='boolean','Invalid component properties')
  valid([n.required,n.produces].every(a=>Array.isArray(a)&&a.every(str)),'Use lists of field names for contracts')
  valid([n.position.x,n.position.y,n.price,n.rate,n.replicas].every(Number.isFinite)&&n.rate>0&&n.price>=0&&Number.isInteger(n.replicas)&&n.replicas>0,'Check position, rates and replicas')
 }
 valid(g.edges.every(e=>[e.id,e.field,e.protocol].every(str))&&new Set(g.edges.map(e=>e.id)).size===g.edges.length,'Invalid edges')
 valid(object(g.input)&&object(g.state)&&object(g.agents)&&Object.values(g.agents).every(str)&&Object.keys(g.agents).length&&str(g.context)&&str(g.memory),'Invalid state or agents')
 valid(Array.isArray(g.files)&&g.files.every(f=>str(f.name)&&str(f.content))&&Array.isArray(g.runs)&&g.runs.every(r=>str(r.date)&&Array.isArray(r.trace)&&r.trace.every(t=>str(t.name)&&str(t.status)&&Number.isFinite(t.ms))),'Invalid artifacts or runs')
 order(g);return g
}
export function patch(g,changes){
 const next=structuredClone(g)
 valid(Array.isArray(changes)&&changes.length&&changes.length<=50,'No valid edits. Try one concrete change.')
 let arrange=false
 for(const c of changes){
  const n=next.nodes.find(x=>x.id===c.id)
  if(c.action==='framework'){next.framework=c.value;continue}
  if(c.action==='connect'){
   next.edges.push({...edge(c.source,c.target),protocol:c.protocol||'JSON',field:c.field||'',equals:c.equals??true});arrange=true;continue
  }
  if(c.action==='disconnect'){next.edges=next.edges.filter(e=>e.source!==c.source||e.target!==c.target);continue}
  if(c.action==='remove'&&n){next.nodes=next.nodes.filter(x=>x!==n);next.edges=next.edges.filter(e=>e.source!==c.id&&e.target!==c.id);continue}
  let target=n
  if(c.action==='add'&&Object.hasOwn(kinds,c.kind)&&!n&&c.id){
   target=block(c.kind,0,c.id);next.nodes.push(target);arrange=true
  }else valid(c.action==='edit'&&n,'Unknown edit or ID '+c.id)
  if(c.op&&target.op!==c.op)target.config={...defaults[c.op]}
  for(const key of ['name','stack','op','config','replicas','rate','price','required','produces','detail','agent'])if(Object.hasOwn(c,key))target[key]=c[key]
 }
 validate(next)
 return arrange?layout(next):next
}
