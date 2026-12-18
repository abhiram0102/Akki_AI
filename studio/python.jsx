import StudioBar,{resumeTab,useRecovery} from './StudioBar.jsx'
import LiveGuide from './LiveGuide.jsx'
import Chat from './Chat.jsx'
import '../client/public/studio/requests.js'
import Repository from './Repository.jsx'
import {Library,FunctionEditor,Dialog,imports,empty,isCode,keyOf} from './workspace.jsx'
import React,{useEffect,useState,useRef,useMemo} from 'react'
import {createRoot} from 'react-dom/client'
import Flow,{Controls,Background,MarkerType} from 'reactflow'
import 'reactflow/dist/style.css'
import dagre from '@dagrejs/dagre'
import CM from '@uiw/react-codemirror'
import {python} from '@codemirror/lang-python'
import {oneDark} from '@codemirror/theme-one-dark'
import {createPatch} from 'diff'
import {zipSync,strToU8} from 'fflate'
import {Play,FlaskConical,Download,Save,Orbit,Sparkles} from 'lucide-react'
import {api,gemma,modelStatus} from './api.mjs'
import tuning from '../python-studio/tune.py'
import workflow from '../python-studio/example/workflow.py'
import agents from '../python-studio/example/agents.py'
import main from '../python-studio/example/main.py'
import test from '../python-studio/example/test_workflow.py'
import requirements from '../python-studio/example/requirements.txt'
import './python.css'
const initial={'workflow.py':workflow,'agents.py':agents,'main.py':main,'test_workflow.py':test}
for(let f in initial)initial[f]=initial[f].replace(/^\uFEFF/,'').replaceAll('\r','')
const extensions=[python()]
function layout(g,selected,trace){
 const d=new dagre.graphlib.Graph().setGraph({ranksep:48,nodesep:34}).setDefaultEdgeLabel(()=>({}))
 for(let id of Object.keys(g.nodes))d.setNode(id,{width:172,height:56})
 for(let e of g.links)d.setEdge(e.source,e.target)
 dagre.layout(d)
 return {nodes:d.nodes().map(id=>{
 const {x,y}=d.node(id),v=g.nodes[id]
 return {id,position:{x:x-86,y:y-28},type:id==='START'?'input':id==='END'?'output':'default',className:(selected===id?'active ':'')+(trace.includes(id)?'passed':''),data:{label:<><strong>{id}</strong><small>{v.fn?(v.file||'workflow.py')+' · L'+(v.line||v.declaration):id==='START'?'Graph input':'Final state'}</small></>}}
 }),edges:g.links.map((e,i)=>({...e,id:String(i),markerEnd:{type:MarkerType.ArrowClosed},labelStyle:{fill:'#b6fff2'},labelBgStyle:{fill:'#16383e'},style:{stroke:e.label?'#57dac4':'#7699c2',strokeWidth:2}}))}
}
function App({saved={},repository=null}){

 const [createFile,requestFile]=useState(false)
 const [repo,setRepo]=useState(repository),[visible,display]=useState(!!(repository&&saved.visible))
 const [capture,remember]=useState(null)
 const [history,revisions]=useState(saved.history??[])
 const [revision,selectRevision]=useState(saved.revision??'')
 const [files,set]=useState(saved.files??empty),[file,open]=useState(saved.file??'workflow.py'),[graph,show]=useState({nodes:{},links:[]}),[selected,pick]=useState(saved.selected??''),[edge,choose]=useState(null)
 const [error,warn]=useState(''),[busy,wait]=useState(''),[log,print]=useState('Run main.py with JSON input or execute the pytest suite.'),[trace,mark]=useState([]),[input,edit]=useState(saved.input??'{}')
 const [task,ask]=useState(''),[memory,note]=useState(saved.memory??''),[draft,preview]=useState(null),[model,status]=useState('Checking model'),[projects,list]=useState([]),[name,title]=useState(saved.name??'Untitled project'),[id,identify]=useState(()=>saved.id??crypto.randomUUID()),[version,rev]=useState(saved.version??0)
 const [example,record]=useState(null)
 const [panel,panelTo]=useState(saved.panel??'Graph'),[modal,dialog]=useState(''),[focus,inspect]=useState(saved.focus??''),[bindings,link]=useState(saved.bindings??{}),[positions,move]=useState(saved.positions??{})
 const recovery=useRecovery('workspace',{files,file,selected,input,memory,name,id,version,panel,focus,bindings,positions,history,revision,visible})
 const upload=useRef(),pending=useRef()
 const synced=graph.files&&Object.keys(files).length===Object.keys(graph.files).length&&Object.keys(files).every(k=>graph.files[k]===files[k])
 const functions=graph.functions||[], current=functions.find(v=>keyOf(v)===focus)
 const linked=bindings[focus]||[]
 function visit(v){
  open(v.file)
  if(!v.fn)return
  inspect(keyOf(v))
  pick(Object.keys(graph.nodes).find(k=>graph.nodes[k].file===v.file&&graph.nodes[k].line===v.line)||'')
  choose(null);jump(v.file,v.line,v.end)
 }
 const attached=current&&Object.values(graph.nodes).some(v=>v.file===current.file&&v.line===current.line)
 async function updateFunction(next,deleting){
  const parsed=await call('parse',{files:next})
  const target=parsed.functions.find(v=>v.file===current.file&&v.line===current.line)
  if(!deleting&&!target)throw Error('Keep the function definition on the first line.')
  if(!deleting&&current.fn!==target.fn){
   if(attached||!current.top)throw Error('Rename connected or nested functions and their references in the file editor.')
   if(functions.some(v=>keyOf(v)===keyOf(target)))throw Error('Function already exists in this module.')
  }
  const updated={...bindings}
  delete updated[focus]
  if(!deleting){
   pending.current=keyOf(target)
   updated[keyOf(target)]=linked
  }
  link(updated);change(next);show(parsed);dialog('');open(current.file)
  if(deleting){inspect('');pick('')}
  print(deleting?'Removed '+focus:'Updated '+keyOf(target))
 }
 function bind(k){
  dirty.current=true
  link({...bindings,[focus]:linked.includes(k)?linked.filter(x=>x!==k):[...linked,k]})
 }
 function remove(k){
  if(!confirm('Remove '+k+' from this draft and unlink it?'))return
  const next={...files};delete next[k]
  change(next);if(file===k)open(Object.keys(next)[0])
  link(Object.fromEntries(Object.entries(bindings).map(([id,keys])=>[id,keys.filter(x=>x!==k)])))
 }
 function reset(name,source,data='{}'){
  if(dirty.current&&!confirm('Replace the unsaved draft?'))return false
  identify(crypto.randomUUID());rev(0);revisions([]);selectRevision("");title(name);change(source);edit(data);note('');ask('');record(null)
  open(source['workflow.py']!==undefined?'workflow.py':Object.keys(source)[0]);inspect('');pick('');move({});link({});panelTo('Graph')
  print('Select an edge to insert a step, or open Functions to write Python.')
 }
 function submit(value,module,code){
  if(modal==='New project')reset(value,empty)
  else if(modal==='New function'){
   pending.current=module+':'+value
   change({...files,[module]:files[module]+code});open(module)
  }else if(modal==='New module'||modal==='New artifact'){
   change({...files,[value]:value.endsWith('.json')?'{}':''});open(value)
  }else if(modal==='Reroute')modify('route',{source:edge.source,target:edge.target,condition:edge.label,name:value})
  else modify(modal==='Insert step'?'insert':'add',{source:edge?.source,target:edge?.target,name:value})
  dialog('')
 }
 useEffect(()=>{
  const target=functions.find(v=>keyOf(v)===pending.current)
  if(target){pending.current=null;visit(target)}
 },[graph])
 const editor=useRef(),abort=useRef(),dirty=useRef(false)
 const call=(mode,extra={})=>api('python-studio','POST',{files,mode,...extra})
 const refresh=()=>api('studio?python=true').then(list).catch(e=>print(e.message))
 useEffect(()=>{refresh()
 const check=()=>modelStatus().then(status).catch(e=>status(e.message))
 check()
 const timer=setInterval(check,30000)
 return ()=>clearInterval(timer)},[])
 useEffect(()=>{
 const leave=e=>{if(recovery!=='Saved locally'&&dirty.current){e.preventDefault();e.returnValue=''}}
 window.addEventListener('beforeunload',leave);return ()=>window.removeEventListener('beforeunload',leave)},[recovery==='Saved locally'])
 useEffect(()=>{let alive=true
 const timer=setTimeout(()=>call('parse').then(g=>{if(alive){show(g);warn('')}}).catch(e=>{if(alive)warn(e.message)}),300)
 return ()=>{alive=false;clearTimeout(timer)}},[files])
 function change(f){if(Object.keys(f).length>48||Object.values(f).join('').length>150000){print('Limit: 48 files and 150,000 characters');return}remember(null);dirty.current=true;set(f);if(!draft)mark([]);choose(null);preview(null)}
 async function job(label,fn){if(busy)return;wait(label);try{await fn()}catch(e){print(e.message)}finally{wait('')}}
 function modify(mode,args){if(draft||error||!synced)return;job('Editing',async()=>{const g=await call(mode,args);change(g.files);show(g);move({});panelTo('Graph');const node=g.nodes[args.name];if(node?.file){visit(node);pick(args.name)}else{inspect('');pick('');open('workflow.py')};print('Updated Python · '+mode)})}
 const flow=useMemo(()=>layout(graph,selected,trace),[graph,selected,trace])
 function jump(f,line,end=line){
 open(f);setTimeout(()=>{const v=editor.current;if(!v||!line||v.state.doc.lines<end)return
 v.dispatch({selection:{anchor:v.state.doc.line(line).from,head:v.state.doc.line(end).to},scrollIntoView:true});v.focus()},100)}
 async function execute(mode,f=files,extra={}){
 remember(null)
 const r=await call(mode,{files:f,...extra,input:mode==='test'?{}:JSON.parse(input)})
 print((r.ok?'PASS':'FAIL')+' · '+mode+' · '+r.ms+' ms\n'+r.log)
 if(mode==='run'&&!r.ok)mark([])
 if(mode==='run'&&r.ok)mark(r.log.split('\n').flatMap(l=>{try{return [JSON.parse(l).node]}catch{return []}}))
 if(mode==='invoke'&&r.ok){
  try{
   const output=JSON.parse(r.log.trim().split('\n').pop())
   if(Object.hasOwn(output,'result'))remember({...extra,input:JSON.parse(input),result:output.result})
  }catch{}
 }
 return r.ok}
 function addTest(){
  const {module,name,input:data,result}=capture
  const filename='test_studio.py'
  let n=1
  while(files[filename]?.includes('def test_'+name+'_'+n+'('))n++
  const literal=value=>'json.loads('+JSON.stringify(JSON.stringify(value))+')'
  const code=[
   '', '', 'def test_'+name+'_'+n+'():',
   '    import asyncio, inspect, json',
   '    from '+module+' import '+name+' as subject',
   '    args = '+literal(Array.isArray(data)?data:[data]),
   '    actual = subject(*args)',
   '    if inspect.iscoroutine(actual):',
   '        actual = asyncio.run(actual)',
   '    assert json.loads(json.dumps(actual, default=str)) == '+literal(result),''
  ].join('\n')
  change({...files,[filename]:(files[filename]||'')+code})
  open(filename);inspect('');pick('');print('Review the captured expectation in '+filename+', then press Test.')
 }
 async function propose(){
 abort.current=new AbortController()
 let goal='Return only the complete updated Python file '+file+' without commentary or Markdown. Preserve all unrelated code.\nTask: '+task+'\nProject instructions: '+memory+'\nSource:\n'+files[file]
 for(const [key,value] of Object.entries(files).sort(([a],[b])=>Number(linked.includes(b))-Number(linked.includes(a))))if((isCode(key)||linked.includes(key))&&key!==file&&goal.length+value.length+key.length<4450)goal+='\nReference only '+key+'\n'+value
 const result=await gemma(goal,abort.current.signal)
 const code=(result.match(/\x60{3}(?:python|py)?\s*([\s\S]*?)\x60{3}/i)?.[1]||result).trim()+'\n'
 const f={...files,[file]:code}
 await call('parse',{files:f})
 preview({prompt:goal,files:f,file,patch:createPatch(file,files[file],code),task});print('Review the proposed change, then test it.')}
 async function save(){
 const r=await api('studio/'+id+'?version='+version,'PUT',{runtime:'python',nodes:[],name,files,input,memory,log,bindings,positions})
 rev(r.version);selectRevision("");dirty.current=false;print('Saved revision '+r.version);await refresh()}
 useEffect(()=>{
  let active=true
  if(version)api('studio/'+id+'/history').then(rows=>{if(active)revisions(rows)}).catch(e=>print(e.message))
  return ()=>{active=false}
 },[id,version])
 function load(pid,old){if(!pid||dirty.current&&!confirm('Discard unsaved changes?'))return
 job('Opening',async()=>{const r=await api('studio/'+pid+(old?'?version='+old:'')),d=r.document;identify(pid);selectRevision(old||'');if(!old)rev(r.version);title(d.name);record(null);change(d.files);edit(d.input);note(d.memory);link(d.bindings||{});move(d.positions||{});pick('');inspect('');ask('');panelTo('Graph');open(d.files['workflow.py']!==undefined?'workflow.py':Object.keys(d.files)[0]);print(old?'Opened revision '+old+' as a draft. Save to create a new revision.':d.log);dirty.current=!!old})}
 function download(training=false){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([zipSync(Object.fromEntries(Object.entries(training?{'tune.py':tuning,'reviewed.jsonl':JSON.stringify(example)+'\n'}:{'requirements.txt':requirements,'_studio/input.json':input,'_studio/last-run.txt':log,...files}).map(([k,v])=>[k,strToU8(v)])))]));a.download=name+(training?'-training':'')+'.zip';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)}
 const locked=!!busy, frozen=locked||!!draft
 const nodes=useMemo(()=>flow.nodes.map(n=>({...n,position:positions[n.id]||n.position})),[flow,positions])
 const uploadFiles=async e=>{
  const selected=Array.from(e.target.files);e.target.value=''
  if(!selected.length)return
  await job('Importing',async()=>{
   const data=await imports(selected)
   if(Object.keys(data).some(k=>k in files)){
    if(!confirm('Replace matching files in this draft?'))return
   }
   const next={...files,...data}
   if(Object.keys(next).length>48||Object.values(next).join('').length>150000)throw Error('Limit: 48 files and 150,000 characters')
   change(next);open(Object.keys(data)[0]);print('Imported '+Object.keys(data).join(', '))
  })
 }
 return <><LiveGuide/>{repo&&<Repository createFile={createFile} requestFile={requestFile} saved={repository||{}} initial={repo.files} name={repo.name} studioFiles={files} visible={visible} back={()=>display(false)} apply={(f,n)=>reset(n,f)}/>}<main style={visible?{display:'none'}:{}}>
 <header className="repoHead"><StudioBar name={name} setName={n=>{dirty.current=true;title(n)}} locked={locked} status={recovery} switchView={()=>{if(!repo)setRepo({files,name});display(true)}}><Chat agent={{instance:id,disabled:locked,project:name,scope:'workspace:'+id,files:files,path:file,applyBatch:changes=>{change({...files,...changes});open(Object.keys(changes)[0])},apply:(p,text)=>{if(Object.values({...files,[p]:text}).join('').length>150000)throw Error('Workspace limit exceeded');change({...files,[p]:text});open(p)}}} project={name} view={'Workspace → '+panel+(current?' · function selected':'')+(edge?' · connection selected':'')+(capture?' · result available':'')} path={file} source={files[file]} model={model}/></StudioBar>
 <div className="fileBar workspaceActions">
 <button disabled={locked} title="Create a file in the Repository editor" onClick={()=>{if(!repo)setRepo({files,name});requestFile(true);display(true)}}>New code file</button>
 <button disabled={frozen} onClick={()=>dialog('New project')}>New Python project</button>
 <button disabled={frozen} onClick={()=>upload.current.click()} title="Add flat Python or text files. For projects use Repository.">Add files</button>
 <input hidden type="file" multiple ref={upload} onChange={uploadFiles}/>
 <select aria-label="Projects" value="" disabled={locked} onChange={e=>e.target.value==='example'?reset('Incident triage',initial,'{"text":"Service outage"}'):load(e.target.value)}><option value="">Open project</option><option value="example">Example · Incident triage</option>{projects.map(p=><option key={p.project} value={p.project}>{p.name} · v{p.version}</option>)}</select>
 {history.length>0&&<select aria-label="Revision history" disabled={frozen} value={revision} onChange={e=>load(id,e.target.value)}><option value="">Latest</option>{history.map(r=><option value={r.version} key={r.version}>v{r.version} · {r.name}</option>)}</select>}
 <button disabled={locked} onClick={()=>job('Saving',save)}><Save/> Save v{version+1}</button><button title="Export ZIP" onClick={()=>download()}><Download/></button>
 <button disabled={locked} onClick={()=>job('Testing',()=>execute('test'))}><FlaskConical/> Test</button><button className="primary" disabled={locked} onClick={()=>job('Running',()=>execute('run'))}><Play/> Run</button></div></header>
 {modal==='Edit function'&&current?<FunctionEditor symbol={current} files={files} attached={attached} apply={updateFunction} close={()=>dialog('')}/>:modal&&<Dialog mode={modal} close={()=>dialog('')} submit={submit} files={files} file={file} graph={graph} edge={edge}/>}
 <section><article><nav>{['Graph','Functions','Artifacts'].map(k=><button key={k} className={panel===k?'tab':''} onClick={()=>panelTo(k)}>{k}{k==='Functions'?' '+functions.length:k==='Artifacts'?' '+Object.keys(files).filter(f=>!isCode(f)).length:''}</button>)}
 {panel==='Graph'&&Object.keys(positions).length>0&&<button onClick={()=>{move({});dirty.current=true}}>Arrange</button>}
 {panel==='Graph'&&<button disabled={frozen||!synced||!!error||!graph.nodes.START} onClick={()=>dialog('New step')}>+ Step</button>}</nav>
 {panel!=='Graph'?<Library tab={panel} functions={functions} files={files} focus={current?focus:''} linked={linked} visit={visit} bind={bind} remove={remove} disabled={frozen} upload={()=>upload.current.click()} add={()=>dialog(panel==='Functions'?'New function':'New artifact')}/>:
 <div className="canvas">{!graph.nodes.START?<p>Open Functions to explore Python. Graph editing uses a builder compiled in workflow.py.</p>:<Flow key={JSON.stringify(graph.links.map(e=>[e.source,e.target]))+Object.keys(graph.nodes).join()} nodes={nodes} edges={flow.edges} fitView fitViewOptions={{padding:.18}}
 onNodesChange={changes=>{
  const moved=changes.filter(c=>c.type==='position'&&c.position&&c.dragging)
  if(moved.length)move(p=>({...p,...Object.fromEntries(moved.map(c=>[c.id,c.position]))}))
 }}
 onNodeDragStop={(_,n)=>{move(p=>({...p,[n.id]:n.position}));dirty.current=true}}
 nodesDraggable={!frozen} nodesConnectable={!frozen&&!!synced} deleteKeyCode={null}
 onConnect={({source,target})=>modify('connect',{source,target})}
 onNodeClick={(_,n)=>{pick(n.id);choose(null);const v=graph.nodes[n.id];if(v.file)visit(v);else{inspect('');jump('workflow.py',v.declaration)}}}
 onEdgeClick={(_,e)=>{choose(e);pick('');inspect('');jump('workflow.py',e.line,e.end)}}>
 <Background color="#354759" gap={18}/><Controls showInteractive={false}/></Flow>}</div>}
 <footer>{error|| (panel!=='Graph'?<>{functions.length} functions · {Object.keys(files).length} files</>:edge?<>{edge.source} → {edge.target}{edge.label?<button disabled={frozen} onClick={()=>dialog('Reroute')}>Reroute</button>:<><button disabled={frozen} onClick={()=>dialog('Insert step')}>Insert step</button><button disabled={frozen} onClick={()=>modify('disconnect',{source:edge.source,target:edge.target})}>Disconnect</button></>}</>:graph.nodes[selected]?.fn?<>{selected}<button disabled={frozen} onClick={()=>modify('remove',{name:selected})}>Detach node</button></>:<><button disabled={frozen} onClick={()=>dialog('New function')}>+ Function</button>Click a path to insert a step. Drag ports to connect.</>)}</footer></article>
 <article><nav>{Object.keys(files).map(k=><button className={file===k?'tab':''} key={k} onClick={()=>{open(k);if(isCode(k)){inspect('');pick('')}}}>{k}</button>)}<button disabled={frozen} onClick={()=>dialog('New module')}>+ Module</button></nav>
 {current&&<div className="inspect"><nav><button onClick={()=>visit(current)}>{current.fn}({current.args})</button>
 <button disabled={frozen||!synced} onClick={()=>dialog('Edit function')}>Edit</button>
 {current.top&&<><button disabled={frozen||!!error} title="JSON object for one argument, array for positional arguments" onClick={()=>job('Running function',()=>execute('invoke',files,{module:current.file.slice(0,-3),name:current.fn}))}>Run function</button>
 {!selected&&graph.nodes.START&&<button disabled={frozen||!!error} onClick={()=>modify('attach',{module:current.file.slice(0,-3),name:current.fn})}>Add to graph</button>}</>}
 <button onClick={()=>panelTo('Artifacts')}>Artifacts · {linked.length}</button></nav>
 {current.calls.length>0&&<small>Calls {current.calls.join(', ')}</small>}
 {current.doc&&<small>{current.doc}</small>}
 {linked.length>0&&<small>Linked · {linked.join(', ')}</small>}</div>}
 <div className="code"><CM key={file} theme={oneDark} extensions={isCode(file)?extensions:[]} height="100%" value={files[file]} editable={!locked&&!draft} onCreateEditor={v=>editor.current=v} onChange={v=>change({...files,[file]:v})} onUpdate={u=>{if(u.selectionSet){const line=u.state.doc.lineAt(u.state.selection.main.head).number;const match=Object.entries(graph.nodes).find(([,n])=>file===n.file&&line>=n.line&&line<=n.end||file==='workflow.py'&&line===n.declaration);const fn=functions.filter(v=>file===v.file&&line>=v.line&&line<=v.end).pop();if(fn)inspect(keyOf(fn));else if(isCode(file))inspect('');pick(match?.[0]||'')}}}/></div>
 <footer>{file} · isolated CPU <span>Langfuse export only</span></footer></article></section>
 <section className="bottom"><article><nav><Sparkles/>{model}<span>{busy}</span></nav>
 {draft?<><pre>{draft.patch}</pre><nav><button disabled={locked} onClick={()=>preview(null)}>Discard</button><button disabled={locked} className="primary" onClick={()=>job('Testing proposal',async()=>{if(await execute('test',draft.files)){if(await execute('run',draft.files)){record({prompt:draft.prompt,answer:draft.files[draft.file]});change(draft.files)}}})}>Test → run → apply</button></nav></>:<><input aria-label="Project context" placeholder="Project memory · included in model requests" disabled={locked} value={memory} onChange={e=>{dirty.current=true;note(e.target.value)}}/><textarea placeholder="Describe an edit to the selected Python file" aria-label="Edit request" value={task} onChange={e=>ask(e.target.value)}/><nav>{busy==='Model editing'?<button onClick={()=>abort.current.abort()}>Cancel</button>:<button disabled={locked||!task||!isCode(file)} onClick={()=>job('Model editing',propose)}>Propose edit · {file}</button>}{example?<button onClick={()=>download(true)}>Export last tested edit + trainer</button>:<span>{model.startsWith('Qwen')?'24,000':'4,500'} chars incl. source</span>}</nav></>}</article>
 <article><nav>{current?"JSON · object or args array":"Execution"} <input aria-label="JSON input" value={input} disabled={locked} onChange={e=>{dirty.current=true;remember(null);edit(e.target.value)}}/>{capture&&<button disabled={frozen} onClick={addTest}>Use result as test</button>}</nav><pre>{log}</pre></article></section></main></>}
createRoot(document.getElementById('root')).render(<Startup/>)
function Startup(){
 const [state,ready]=useState(null)
 useEffect(()=>{resumeTab().then(ready)},[])
 return state?<App saved={state.workspace||{}} repository={state.repository}/>:<p role="status">Opening Studio…</p>
}
