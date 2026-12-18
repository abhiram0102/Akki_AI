import React,{useEffect,useState,useRef} from 'react'
import {createRoot} from 'react-dom/client'
import ReactFlow,{Background,MiniMap,Handle,Position,MarkerType,ReactFlowProvider,useReactFlow} from 'reactflow'
import 'reactflow/dist/style.css'
import {Box,RadioTower,Network,Database,Layers,BrainCircuit,Braces,Workflow,FlaskConical,FileBox,Shuffle,Plus,Play,Square,Settings2,FolderOpen,Save,Undo2,Redo2,Maximize,ZoomIn,ZoomOut,GitBranch,Activity,FileCode2,Sparkles,History,PackageOpen,Trash2,X,ChevronRight,Check,Cpu,ArrowLeft,BookOpen,Download,PanelRight,LayoutGrid,Orbit,ShieldCheck,Server,ScrollText} from 'lucide-react'
import {zipSync,strToU8} from 'fflate'
import {run,sizing,serviceFiles} from './engine.mjs'
import {templates,create,layout,kinds,block,edge,defaults,validate,patch} from './model.mjs'
import {api,gemma,prompt,modelStatus} from './api.mjs'
import './style.css'
const icons={Source:RadioTower,Gateway:Network,Service:Box,Database,Cache:Layers,Queue:GitBranch,Agent:BrainCircuit,Test:FlaskConical,Artifact:FileBox,Transform:Shuffle,Custom:Cpu}
const panels={'Components':Plus,'Inspector':Settings2,'Assistant':Sparkles,'Context':BookOpen,'Agents':BrainCircuit,'Artifacts':FileCode2,'Runs':Activity,'Capacity':Server,'Versions':History,'Projects':FolderOpen}
const fmt=x=>JSON.stringify(x,null,2)
const download=(name,data)=>{
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([data]));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
}
function Button({icon:I,title,active,children,...props}){return <button title={title} aria-label={title} data-active={active} {...props}>{I&&<I size={16}/>}{children}</button>}
function Field({label,value,on,options,large=false,numeric=false}){
 const props={value:value??'',onChange:e=>on(numeric?Number(e.target.value):e.target.value)}
 return <label>{label}{options?<select {...props}>{options.map(o=><option key={o}>{o}</option>)}</select>:large?<textarea rows={4} {...props}/>:<input type={numeric?'number':'text'} {...props}/>}</label>
}
function Json({label,value,on}){
 const [raw,set]=useState(fmt(value)),[err,error]=useState('')
 useEffect(()=>{set(fmt(value));error('')},[fmt(value)])
 return <><label>{label}<textarea className="mono" rows={Math.min(10,Math.max(3,raw.split('\n').length))} value={raw} onChange={e=>{set(e.target.value);error('Apply changes before running')}}/></label>{raw!==fmt(value)&&<div className="line"><Button onClick={()=>{try{const x=JSON.parse(raw);if(!x||Array.isArray(x)||typeof x!=='object')throw Error('Use a JSON object');on(x);set(fmt(x));error('')}catch(e){error(e.message)}}}>Apply JSON</Button><small>{err}</small></div>}</>
}
function Block({data:{n,level,step,load,highlight,vertical}}){
 const I=icons[n.kind],color=kinds[n.kind][2]
 return <div className={'block '+(vertical?'vertical ':'')+(highlight?'selected ':'')+(n.offline?'failed':step?.status||'')} style={{'--accent':color}}>
  <Handle type="target" position={vertical?Position.Top:Position.Left}/>
  <div className="line"><i><I size={20}/></i><div className="grow"><small>{n.kind}</small><strong>{n.name}</strong></div>{step?.status==='passed'?<Check size={15}/>:<b className="dot"/>}</div>
  <footer><span>{n.stack}</span><span>{n.offline?'Fault':step?step.status:level===2?Math.round(load.load*100)+'% load':'× '+n.replicas}</span></footer>
  {level===1&&<div className="contract"><b>{n.op}()</b><div>In · {n.required.join(', ')||'JSON'}</div><div>Out · {n.produces.join(', ')||'JSON'}</div></div>}
  {level===2&&<meter min="0" max="1" value={Math.min(1,load.load)} high=".75" optimum=".5"/>}
  <Handle type="source" position={vertical?Position.Bottom:Position.Right}/>
 </div>
}
const types={component:Block}
function Studio(){
 const flow=useReactFlow()
 const [g,set]=useState(()=>create('Commerce pipeline')),[id,select]=useState('n2'),[side,panel]=useState(innerWidth>1050?'Inspector':''),[level,zoom]=useState(0)
 const [pid,project]=useState(crypto.randomUUID()),[version,rev]=useState(0),[saved,stamp]=useState(''),[list,rows]=useState([]),[history,revisions]=useState([])
 const [busy,work]=useState(''),[notice,msg]=useState(''),[health,link]=useState('Checking'),[trace,record]=useState([]),[traffic,rate]=useState(500)
 const [role,as]=useState('Architect'),[question,ask]=useState(''),[mode,tool]=useState('Edit graph'),[proposal,preview]=useState(null),[response,reply]=useState(''),[filename,fileName]=useState('implementation.ts')
 const [attachment,attach]=useState(null)
 const [past,back]=useState([]),[future,ahead]=useState([]),controller=useRef(),timer=useRef(),input=useRef()
 const node=g.nodes.find(n=>n.id===id),wire=g.edges.find(e=>e.id===id),loads=sizing(g,traffic)
 const toast=s=>{msg(String(s));clearTimeout(timer.current);timer.current=setTimeout(()=>msg(''),6000)}
 const fit=()=>setTimeout(()=>flow.fitView({padding:.14,duration:260,maxZoom:1.18}),180)
 const remember=key=>window.history.replaceState(null,'','#'+key)
 const put=(next,resize=false)=>{
  try{validate(next)}catch(e){toast(e.message);return}
  back([...past.slice(-29),g]);ahead([]);set(next);preview(null);record([])
  if(resize)fit()
 }
 const update=o=>put({...g,...o})
 const change=o=>update({nodes:g.nodes.map(n=>n===node?{...n,...o}:n)})
 const route=o=>update({edges:g.edges.map(e=>e===wire?{...e,...o}:e)})
 const undo=(forward=false)=>{
  const stack=forward?future:past;if(!stack.length||busy)return
  ;(forward?back:ahead)(s=>[...s,g]);(forward?ahead:back)(stack.slice(0,-1));set(stack.at(-1));preview(null);record([])
 }
 const remove=()=>{update({nodes:g.nodes.filter(n=>n.id!==id),edges:g.edges.filter(e=>![e.id,e.source,e.target].includes(id))});select(null)}
 const show=k=>{panel(k);if(k==='Assistant')modelStatus().then(link).catch(()=>link('Reconnect'));if(k==='Projects')api('studio').then(rows).catch(e=>toast(e.message));if(k==='Versions')api('studio/'+pid+'/history').then(revisions).catch(e=>toast(e.message))}
 const open=(doc,key=crypto.randomUUID(),v=0)=>{
  validate(doc)
  if(g!==saved&&(past.length||version)&&!confirm('Leave without saving current changes?'))return
  remember(v?key:"");attach(null);set(doc);stamp(v?doc:null);rev(v);project(key);back([]);ahead([]);record([]);select(doc.nodes[0]?.id);panel('');preview(null);reply('');ask('');as(Object.keys(doc.agents)[0]);fit()
 }
 const task=async(label,fn)=>{
  if(busy)return
  const c=controller.current=new AbortController()
  work(label)
  try{await fn(c.signal)}catch(e){toast(c.signal.aborted?'Stopped':e.message)}finally{work('');controller.current=null}
 }
 const save=()=>task('Saving',async()=>{
  const d=await api('studio/'+pid+'?version='+version,'PUT',validate(g))
  remember(pid);rev(d.version);stamp(g);toast('Saved revision '+d.version)
  if(side==='Versions')show('Versions')
 })
 useEffect(()=>{
  const key=location.hash.slice(1)
  if(/^[a-f0-9-]{36}$/.test(key))task('Opening',async()=>{const d=await api('studio/'+key);open(d.document,key,d.version)})
  modelStatus().then(link).catch(()=>link('Reconnect'))
  api('studio').then(rows).catch(e=>toast(e.message))
 },[])
 useEffect(()=>{
  const warn=e=>{if(g!==saved&&(past.length||version)){e.preventDefault();e.returnValue=''}}
  window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn)
 },[g,saved,past,version])
 const execute=(only,repeat=1)=>task('Running',async signal=>{
  if(repeat>1&&g.nodes.some(n=>n.op==='agent'))throw Error('Run agent workflows individually.')
  record([]);panel('Runs')
  const samples=[]
  let result
  for(let i=0;i<repeat;i++){
   result=await run(g,{only,signal,step:t=>{if(repeat===1)record(a=>[...a,t])},agent:(n,data)=>gemma([g.agents[n.agent]||'',n.config.instruction,g.context,g.memory,fmt(data)].join('\n'),signal)})
   samples.push(result.ms)
   if(signal.aborted)throw Error('Stopped')
  }
  samples.sort((a,b)=>a-b)
  const entry={...result,date:new Date().toISOString(),repeat,p95:samples[Math.ceil(.95*repeat)-1]}
  delete entry.state;delete entry.artifacts
  put({...g,state:result.state,files:[...result.artifacts,...g.files].slice(0,40),runs:[entry,...g.runs].slice(0,15)})
  record(entry.trace);toast(result.ok?'Run passed':'Run failed · inspect the trace')
 })
 const propose=()=>task('Thinking',async signal=>{
  preview(null);reply('')
  const request=attachment&&mode==='Generate file'?question+'\nRevise the following existing file. Return its complete replacement. File name '+attachment.name+'\n'+attachment.content:question
  const answer=await gemma(prompt(g,id,role,request,mode),signal)
  reply(answer)
  if(mode==='Edit graph'){
   const changes=JSON.parse(answer.slice(answer.indexOf('['),answer.lastIndexOf(']')+1))
   const next=patch(g,changes)
   preview({next,changes})
  }
 })
 const add=kind=>{
  const n=block(kind)
  if(node)n.position={x:node.position.x+(g.vertical?0:285),y:node.position.y+(g.vertical?155:0)}
  while(g.nodes.some(a=>Math.abs(a.position.x-n.position.x)<215&&Math.abs(a.position.y-n.position.y)<120))n.position.y+=160
  put({...g,nodes:[...g.nodes,n]},true);select(n.id);show('Inspector')
 }
 const insert=kind=>{
  const n=block(kind)
  const updated={...g,nodes:[...g.nodes,n],edges:[...g.edges.filter(e=>e!==wire),{...wire,target:n.id},edge(n.id,wire.target)]}
  put(layout(updated),true);details(n)
 }
 const details=n=>{select(n.id);panel('Inspector')}
 const code=response.replace(/^\x60{3}[^\n]*\n|\n\x60{3}\s*$/g,'')
 const exportService=()=>{
  const contents=serviceFiles(g)
  g.files.forEach((f,i)=>{contents['artifacts/'+(i+1)+'-'+f.name.replace(/[^\w.\-]/g,'_')]=f.content})
  download('akki-'+g.framework+'.zip',zipSync(Object.fromEntries(Object.entries(contents).map(([k,v])=>[k,strToU8(v)]))))
 }
 const affected=new Set([id])
 for(let i=0;i<g.nodes.length;i++)for(const e of g.edges)if(affected.has(e.source))affected.add(e.target)
 const [drag,move]=useState({})
 const nodes=g.nodes.map((n,i)=>({id:n.id,position:drag[n.id]||n.position,type:'component',data:{n,level,vertical:g.vertical,load:loads.find(l=>l.id===n.id),step:trace.find(t=>t.id===n.id),highlight:id===n.id}}))
 const edges=g.edges.map(e=>{
  const active=e.id===id||affected.has(e.source),color=active?'#69dcee':'#58738d'
  return {...e,type:g.vertical?'default':'smoothstep',animated:busy==='Running'||trace.some(t=>t.id===e.source&&t.status==='passed'),label:level===1||e.field?e.field||e.protocol:'',labelStyle:{fill:'#dce8fa'},labelBgStyle:{fill:'#192535'},style:{stroke:color,strokeWidth:e.id===id?4:2},markerEnd:{type:MarkerType.ArrowClosed,color}}
 })
 const stackPicker=<Field label="Export framework" value={g.framework} options={['Fastify','Express']} on={framework=>update({framework})}/>
 const exportButton=<Button icon={PackageOpen} onClick={exportService}>Export {g.framework} service</Button>
 return <main>
  <header><a href="/" title="AKKI chat"><ArrowLeft size={16}/><Orbit size={24}/><b>Studio</b></a><Button icon={FolderOpen} title="Open projects" onClick={()=>show('Projects')}/><input aria-label="Project name" className="project" value={g.name} onChange={e=>update({name:e.target.value})} disabled={!!busy}/><span className="meta">{g===saved?'Saved v'+version:'Draft'}</span>
   <div className="grow"/><Button title="Undo" icon={Undo2} disabled={!past.length||!!busy} onClick={()=>undo()}/><Button title="Redo" icon={Redo2} disabled={!future.length||!!busy} onClick={()=>undo(true)}/>
   <Button title="Save revision" icon={Save} disabled={!!busy} onClick={save}><span className="optional">Save</span></Button>
   {busy?<Button className="danger" icon={Square} onClick={()=>controller.current.abort()}>{busy}</Button>:<Button className="primary" icon={Play} onClick={()=>execute()}>Run</Button>}
  </header>
  <nav>{Object.entries(panels).map(([label,I])=><Button key={label} icon={I} title={label==='Assistant'?'Assistant assistant':label} active={side===label} onClick={()=>show(side===label?'':label)}/>)}</nav>
  <section className={'canvas level'+level}>
   <div className="toolbar">{['HLD','LLD','Scale'].map((x,i)=><Button key={x} active={level===i} onClick={()=>{zoom(i);if(i===2)show('Capacity');if(i!==2&&innerWidth<=1050)panel('');if(i===1&&node)show('Inspector');fit()}}>{x}</Button>)}
   <Button title="Switch layout" icon={LayoutGrid} disabled={!!busy} onClick={()=>put(layout(g,!g.vertical),true)}/></div>
   <Button className="ai" icon={Sparkles} onClick={()=>show('Assistant')}>Assistant</Button>
   <ReactFlow nodes={nodes} edges={edges} nodeTypes={types} fitView fitViewOptions={{padding:.14,maxZoom:1.18}} minZoom={.12} maxZoom={2.8} deleteKeyCode={null}
    nodesDraggable={!busy} nodesConnectable={!busy} onNodeClick={(_,n)=>details(n)} onNodeDoubleClick={(_,n)=>{details(n);zoom(1);flow.fitView({nodes:[n],maxZoom:1.3,duration:300})}}
    onEdgeClick={(_,e)=>details(e)} onPaneClick={()=>{select(null);if(innerWidth<1050)panel('')}}
    onNodeDrag={(_,a)=>move({[a.id]:a.position})} onNodeDragStop={(_,a)=>{move({});update({nodes:g.nodes.map(n=>n.id===a.id?{...n,position:a.position}:n)})}}
    onConnect={({source,target})=>update({edges:[...g.edges,edge(source,target)]})}>
    <Background gap={22} size={1.3} color="#31425a"/><MiniMap pannable zoomable nodeColor={n=>kinds[n.data.n.kind][2]} maskColor="#0c1328a6" style={{width:124,height:78,background:'#1a283b'}}/>
   </ReactFlow>
   {!nodes.length&&<div className="empty"><Workflow/><h2>Start a system</h2><Button onClick={()=>show('Components')}>Add a component</Button> <Button onClick={()=>show('Assistant')}>Design with Assistant</Button></div>}
   <div className="tools"><Button title="Zoom out" icon={ZoomOut} onClick={()=>flow.zoomOut()}/><Button title="Fit graph" icon={Maximize} onClick={fit}/><Button title="Zoom in" icon={ZoomIn} onClick={()=>flow.zoomIn()}/></div>
  </section>
  {side&&<aside><div className="line heading"><h2>{side}</h2><Button icon={X} title="Close panel" onClick={()=>panel('')}/></div>
  <fieldset disabled={!!busy}>
  {side==='Projects'&&<><h3>New project</h3>{Object.keys(templates).map(name=><Button className="wide" key={name} icon={Plus} onClick={()=>open(create(name))}>{name}</Button>)}
   <h3>Saved projects</h3>{list.map(r=><Button key={r.project} className="wide" icon={FolderOpen} onClick={()=>task('Opening',async()=>{const d=await api('studio/'+r.project);open(d.document,r.project,d.version)})}>{r.name} · v{r.version}</Button>)}
   <h3>Transfer</h3><Button icon={Download} onClick={()=>download('studio.json',fmt(g))}>Project JSON</Button>
   <label>Import project<input type="file" accept=".json" onChange={async e=>{try{open(JSON.parse(await e.target.files[0].text()))}catch(err){toast(err.message)}}}/></label></>}
  {side==='Components'&&<><p>Add a block, then drag its right port to another block’s left port.</p><div className="palette">{Object.entries(icons).map(([kind,I])=><Button icon={I} key={kind} style={{color:kinds[kind][2]}} onClick={()=>add(kind)}>{kind}</Button>)}</div><h3>Runtime</h3>{stackPicker}{exportButton}</>}
  {side==='Inspector'&&(node?<React.Fragment key={node.id}>
   <div className="line"><small>{node.kind} / {node.id}</small><div className="grow"/><Button title="Delete block" icon={Trash2} onClick={remove}/></div>
    {level===1&&<div className="method">
   {g.edges.filter(e=>e.target===id).map(e=><Button key={e.id} onClick={()=>details(e)}>{g.nodes.find(n=>n.id===e.source).name} → {e.protocol}</Button>)}
   <section>Input <code>{node.required.join(', ')||'JSON'}</code></section>
   <section><Braces size={14}/> {node.op}() <code>{node.stack}</code></section>
   <section>Output <code>{node.produces.join(', ')||'JSON'}</code></section>
   {g.edges.filter(e=>e.source===id).map(e=><Button key={e.id} onClick={()=>details(e)}>{e.protocol} → {g.nodes.find(n=>n.id===e.target).name}</Button>)}
   {trace.find(t=>t.id===id)&&<pre>{fmt(trace.find(t=>t.id===id).value)}</pre>}</div>}
   <Field label="Component"  value={node.name} on={name=>change({name})}/>
   <Field label="Technology" value={node.stack} on={stack=>change({stack})}/>
   <Field label="Executable operation" options={Object.keys(defaults)} value={node.op} on={op=>change({op,config:{...defaults[op]}})}/>
   {node.op==='agent'&&<Field label="Agent" value={node.agent} options={Object.keys(g.agents)} on={agent=>change({agent})}/>}
   <Json label="Operation settings" value={node.config} on={config=>change({config})}/>
   <Button icon={Play} onClick={()=>execute(id)}>Test with project input</Button>
   <h3>Low-level design</h3>
   {['required','produces'].map(k=><Field key={k} label={k==='required'?'Required fields, comma separated':'Output fields, comma separated'} value={node[k].join(',')} on={v=>change({[k]:v?v.split(',').map(x=>x.trim()):[]})}/>)}
   <Field large label="Methods, schema and constraints" value={node.detail} on={detail=>change({detail})}/>
   <h3>Runtime assumptions</h3>{[['replicas','Replicas'],['rate','Requests/s per replica'],['price','USD per hour per replica']].map(([k,l])=><Field key={k} numeric label={l} value={node[k]} on={v=>change({[k]:v})}/>)}
   <Button className={node.offline?'danger':''} onClick={()=>change({offline:!node.offline})}>{node.offline?'Restore block':'Inject outage'}</Button>
   <h3>Downstream impact</h3>{g.nodes.filter(n=>n!==node&&affected.has(n.id)).map(n=><Button key={n.id} onClick={()=>details(n)}>{n.name}</Button>)}
  </React.Fragment>:wire?<><p>{wire.source} → {wire.target}</p><Field label="Protocol" value={wire.protocol} on={protocol=>route({protocol})}/><Field label="Route when field matches (blank for always)" value={wire.field} on={field=>route({field})}/><Json label="Expected value" value={{equals:wire.equals}} on={x=>route({equals:x.equals})}/><h3>Insert a step</h3><div className="palette">{['Transform','Test','Service','Agent'].map(k=><Button key={k} icon={icons[k]} onClick={()=>insert(k)}>{k}</Button>)}</div><Button icon={Trash2} onClick={remove}>Disconnect</Button></>:<p>Choose a block or connection. Double-click a block to inspect its contract.</p>)}

  {side==='Assistant'&&<>
   <p>{health} · Review all changes before applying.</p>
   <Field label="Mode" options={['Edit graph','Review','Generate file']} value={mode} on={v=>{attach(null);tool(v);preview(null);reply('')}}/>
   <Field label="Agent" options={Object.keys(g.agents)} value={role} on={as}/>
   <small>Focus · {node?.name||'Whole project'}</small>
   {attachment&&<details open><summary>Original · {attachment.name}</summary><pre>{attachment.content}</pre></details>}
   <Field large label="Request"  value={question} on={ask}/>
   <Button className="primary" icon={Sparkles} onClick={propose} disabled={!question.trim()}>Ask Assistant</Button>
   {response&&<><h3>{proposal?'Proposed changes':'Model response'}</h3> {proposal?<>{proposal.changes.map((c,i)=>{
      const before=g.nodes.find(n=>n.id===c.id)
      return <div key={i} className="diff"><strong>{c.action} · {before?.name||c.id||c.source||g.framework}</strong>{Object.entries(c).filter(([k])=>!['id','action'].includes(k)).map(([k,v])=><p key={k}>{k} {before?.[k]!==undefined&&<del>{JSON.stringify(before[k])}</del>} <ins>{JSON.stringify(v)}</ins></p>)}</div>})}<details><summary>Inspect patch</summary><pre>{fmt(proposal.changes)}</pre></details></>:<pre>{response}</pre>}
    {proposal&&<Button icon={Check} onClick={()=>{put(proposal.next,true);reply('');toast('Changes applied. Save to create a revision.')}}>Apply changes</Button>}
    {attachment&&<Button icon={Check} disabled={!g.files.includes(attachment)} onClick={()=>{update({files:g.files.map(f=>f===attachment?{...f,content:code}:f)});attach(null);reply('');show('Artifacts')}}>Replace reviewed file</Button>}
    <Field label="Artifact filename"  value={filename} on={fileName}/><Button onClick={()=>update({files:[{name:filename,content:code},...g.files]})}>Keep as artifact</Button></>}
   <p>Requests include project context, memory, the selected block and a compact graph. Large graphs are truncated. Generated source is stored as text.</p>
  </>}
  {side==='Context'&&<>
   <Json label="Run input" value={g.input} on={input=>update({input})}/>
   <Json label="Workflow state" value={g.state} on={state=>update({state})}/>
   <Button onClick={()=>update({state:{}})}>Clear state</Button>
   <Field large label="Project context · requirements" value={g.context} on={context=>update({context})}/>
   <Field large label="Persistent memory · decisions" value={g.memory} on={memory=>update({memory})}/>
   <p>Saving records these values in version history. Keep secrets out of inputs and model context.</p>
  </>}
  {side==='Agents'&&<><p>Each role uses your active model. Assign roles in the inspector on an agent operation.</p>
   {Object.entries(g.agents).map(([a,text])=><div key={a}><Field large label={a} value={text} on={s=>update({agents:{...g.agents,[a]:s}})}/>
   <Button disabled={Object.keys(g.agents).length===1||g.nodes.some(n=>n.agent===a&&n.op==='agent')} onClick={()=>{const agents={...g.agents};delete agents[a];as(Object.keys(agents)[0]);update({agents})}}>Remove role</Button></div>)}
   <form onSubmit={e=>{e.preventDefault();const a=input.current.value.trim();if(a&&!Object.hasOwn(g.agents,a)){update({agents:{...g.agents,[a]:'Describe this role.'}});input.current.value=''}}}><label>New agent<input ref={input}/></label><Button icon={Plus}>Create role</Button></form></>}
  {side==='Artifacts'&&<>{stackPicker}{exportButton}<p>Portable Node.js workflow. Technology labels describe the design. Agent nodes require an adapter outside AKKI.</p>
   <h3>Project files</h3><Button icon={Plus} onClick={()=>update({files:[{name:'notes.md',content:''},...g.files]})}>New file</Button>
   {g.files.map((f,i)=><details key={i}><summary>{f.name}</summary><Field label="Filename" value={f.name} on={name=>update({files:g.files.map((v,j)=>j===i?{...v,name}:v)})}/><Field large label="Content" value={f.content} on={content=>update({files:g.files.map((v,j)=>j===i?{...v,content}:v)})}/><Button icon={Sparkles} onClick={()=>{attach(f);fileName(f.name);tool('Generate file');reply('');preview(null);ask('');show('Assistant')}}>Edit with Assistant</Button><Button icon={Download} onClick={()=>download(f.name,f.content)}>Download</Button><Button icon={Trash2} title="Remove file" onClick={()=>update({files:g.files.filter((_,j)=>j!==i)})}/></details>)}
   <h3>Generated service</h3>{Object.entries(serviceFiles(g)).map(([k,v])=><details key={k}><summary>{k}</summary><pre>{v}</pre></details>)}
  </>}
  {side==='Runs'&&<><div className="line"><Button icon={Play} onClick={()=>execute()}>Run all</Button><Button onClick={()=>execute(null,100)}>Benchmark ×100</Button></div>
   <p>Measured in this browser. Benchmarks run sequentially on the same input and starting state. Agent steps use live Assistant.</p>
   {busy&&trace.map(t=><p key={t.id}>{t.name} · {t.status}</p>)}
   {g.runs.map((r,i)=><details key={r.date} open={!i}><summary>{r.ok?'Passed':'Failed'} · {new Date(r.date).toLocaleTimeString()} · {r.repeat}×</summary>
    <small>p95 {r.p95.toFixed(3)} ms</small>
    {r.trace.map((row,j)=><div className={'row '+row.status} key={j}><Button onClick={()=>{record(r.trace.slice(0,j+1));select(row.id)}}>{j+1}. {row.name} · {row.status}</Button><pre>{row.error||fmt(row.value)}</pre></div>)}
    <Button onClick={()=>download('trace.json',fmt(r))}>Export trace</Button></details>)}</>}
  {side==='Capacity'&&<>
   <h3>Capacity estimate</h3>
   {!!loads.length&&<div className="forecast"><small>Estimated bottleneck</small><strong>{loads.reduce((a,b)=>a.capacity<=b.capacity?a:b).name}</strong><svg viewBox="0 0 252 88" role="img" aria-label="Estimated throughput under increasing demand">{Array.from({length:20},(_,i)=>{
    const demand=traffic*(i+1)/10,capacity=Math.min(...loads.map(l=>l.capacity)),served=Math.min(demand,capacity)
    const y=x=>x*80/Math.max(1,2*traffic)
    return <g key={i}><rect x={i*12.6} y={86-y(demand)} width={9} height={y(demand)} rx={2} fill="#ef9975"/><rect x={i*12.6} y={86-y(served)} width={9} height={y(served)} rx={2} fill="#66d2cb"/></g>
   })}</svg><small>0 → {traffic*2} req/s · Orange exceeds capacity</small></div>}<Field numeric label="Requests per second" value={traffic} on={x=>rate(Math.max(0,x))}/>
   <input aria-label="Traffic" type="range" min="0" max="10000" step="50" value={traffic} onChange={e=>rate(+e.target.value)}/>
   <p>Assumes each request visits each block once, with linear scaling. Target utilization is 75%. Costs use your rates and 730 hours.</p>
   <h2>${loads.reduce((a,n)=>a+n.cost,0).toFixed(2)} / month</h2>
   <Button onClick={()=>update({nodes:g.nodes.map((n,i)=>({...n,replicas:Math.max(1,loads[i].needed)}))})}>Apply recommended replicas</Button>
   {loads.slice().sort((a,b)=>b.load-a.load).map(l=><div key={l.id} className="row"><Button onClick={()=>details(l)}>{l.name} · {l.capacity?Math.round(l.load*100)+'%':'Offline'}</Button><meter min="0" max="1" value={Math.min(l.load,1)} high=".75" optimum=".4"/><small>{l.capacity} req/s · Target {Math.max(1,l.needed)} replicas</small></div>)}
  </>}
  {side==='Versions'&&<><p>Restoring changes the draft. Save it as a new revision to retain both versions.</p>{history.map(h=><Button key={h.version} className="wide" onClick={()=>task('Restoring',async()=>{const d=await api('studio/'+pid+'?version='+h.version);put(d.document,true);toast('Restored v'+h.version)})}>v{h.version} · {new Date(h.created_at).toLocaleString()}</Button>)}</>}
  </fieldset></aside>}
  <footer className="bottom"><span>{nodes.length} blocks</span><span>{edges.length} links</span><Button onClick={()=>show('Artifacts')}>{g.framework}</Button><div className="grow"/><a href="/browser/setup.html" title="Assistant settings">{health}</a></footer>
  {notice&&<div className="toast" role="status" onClick={()=>msg('')}>{notice}</div>}
 </main>
}
createRoot(document.getElementById('studio')).render(<ReactFlowProvider><Studio/></ReactFlowProvider>)
