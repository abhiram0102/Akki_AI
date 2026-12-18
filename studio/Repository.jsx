import StudioBar,{useRecovery} from './StudioBar.jsx'
import {collectFolder,generatedPath} from './folder.mjs'
import Chat from './Chat.jsx'
import {Orbit,FolderOpen,FileArchive,Network,Files,GitBranch,Boxes,Activity,Save,Download,Terminal,ChevronDown,ChevronUp,FileCode2,Undo2,Workflow} from 'lucide-react'
import {Requests,useShelf} from './Session.jsx'
import TraceView from './TraceView.jsx'
import SourceFlow from './SourceFlow.jsx'
import DependencyMap from './DependencyMap.jsx'
import React,{useState,useMemo,useRef,useEffect} from 'react'
import CM from '@uiw/react-codemirror'
import {detect,languageOptions,suffix} from './languages.mjs'
import {oneDark} from '@codemirror/theme-one-dark'
import {createPatch} from 'diff'
import {api,gemma} from './api.mjs'
import {analyze,dependencies,flatten,pack,readRepo,startFile,folderSelection,raw,decode,encodeProject,validate,moduleName,renamePlan} from './repository.mjs'
import './repository.css'

const modes=[...new Set(languageOptions.map(l=>l.name))].sort()
const plain=[]
function useLanguage(path,binary){
 const [choices,change]=useState({}),[loaded,set]=useState(null)
 const choice=choices[path]||''
 const lang=detect(path,choice)
 const desc=binary?null:lang.desc
 useEffect(()=>{
  let active=true
  if(desc)desc.load().then(support=>{if(active)set({desc,extensions:[support]})}).catch(()=>{if(active)set({desc,extensions:plain,error:true})})
  return ()=>{active=false}
 },[desc])
 return {lang,choice,choose:v=>change(prev=>({...prev,[path]:v})),extensions:desc&&loaded?.desc===desc?loaded.extensions:plain,error:desc&&loaded?.desc===desc&&loaded.error}
}
function download(name,data){
 const link=document.createElement('a')
 link.href=URL.createObjectURL(new Blob([data]))
 link.download=name
 link.click()
 setTimeout(()=>URL.revokeObjectURL(link.href),3000)
}
const identity=n=>[n.path,n.kind,n.from,n.name].join(':')
function tree(index,query,artifacts){
 const root={children:[]},dirs=new Map()
 for(const node of Object.values(index)){
  const path=node.path
  if(artifacts&&node.kind!=='binary'&&detect(path).structured)continue
  if(query&&!path.toLowerCase().includes(query)&&!flatten(node).some(n=>n.name.toLowerCase().includes(query)))continue
  let parent=root,dir=''
  for(const name of path.split('/').slice(0,-1)){
   dir+=name+'/'
   if(!dirs.has(dir)){
    const folder={name,kind:'folder',path:dir,children:[]}
    dirs.set(dir,folder);parent.children.push(folder)
   }
   parent=dirs.get(dir)
  }
  parent.children.push(node)
 }
 return root.children
}
function Branch({items,ctx,depth=0}){
 const [max,limit]=useState(80)
 return <div className="branch">{items.slice(0,Math.max(max,items.findIndex(n=>identity(n)===ctx.active||ctx.open.has(identity(n))&&ctx.selected?.from>=n.from&&ctx.selected?.to<=n.to&&ctx.selected?.path===n.path)+1)).map(n=>{
  const id=identity(n),open=ctx.open.has(id)||!!ctx.query&&n.kind==='folder'
  const children=ctx.detail?n.children:n.children.filter(x=>['file','folder','binary','class','function','import'].includes(x.kind))
  const canExpand=!!children.length
  const target=n.target&&ctx.index[n.target]
  const dest=target&&(n.kind==='import'?target:flatten(target).find(x=>x.kind==='function'&&x.name===n.symbol))
  return <div key={id} className={'twig '+n.kind}>
    <div className={'vertex '+(ctx.active===id?'chosen':'')}>
    <button aria-expanded={canExpand?open:undefined} title={n.signature||n.name} onClick={()=>ctx.visit(n,true)}>
    <i>{canExpand?open?'−':'+':'·'}</i><strong>{n.name}</strong>
    <small>{n.kind==='folder'?children.length+' items':n.kind+(n.line>1?' · '+n.line:'')}</small></button>
    {n.kind==='function'&&<button className="jump" onClick={()=>ctx.inspect(n)}>Calls ↗</button>}
    {dest&&<button className="jump" title={'Open '+dest.path} onClick={()=>ctx.visit(dest,false)}>↗ {dest.path.split('/').pop()}</button>}
    </div>
    {open&&canExpand&&depth<60&&<Branch items={children} ctx={ctx} depth={depth+1}/>}
   </div>
 })}{items.length>max&&<button onClick={()=>limit(max+80)}>Show more · {items.length-max} remaining</button>}</div>
}
function Binary({path,data}){
 const url=useMemo(()=>URL.createObjectURL(new Blob([data])),[data])
 useEffect(()=>()=>URL.revokeObjectURL(url),[url])
 return <div className="binaryPreview"><b>{path}</b><p>{data.length.toLocaleString()} bytes</p>
 {/\.(png|gif|webp|jpe?g|bmp|ico)$/i.test(path)&&<img src={url} alt={path}/>}
 <p>First {Math.min(128,data.length)} bytes</p>
 <pre>{Array.from(data.slice(0,128),(n,i)=>(i&&i%16===0?'\n':'')+n.toString(16).padStart(2,'0')).join(' ')}</pre></div>
}

export default function Repository({createFile,requestFile,saved={},initial,studioFiles,name,back,apply,visible}){
 const [agentScope,setAgentScope]=useState(()=>saved.agentScope||crypto.randomUUID())
 const shelf=useShelf()
 const [requests,capture]=useState(false),[layout,arrange]=useState(saved.layout??{}),[draftGraph,stash]=useState(saved.draftGraph??null)
 const [tracing,trace]=useState(saved.tracing??false)
 const manifest='.akki/artifact-links.json'
 const [expanded,toggle]=useState(saved.expanded??new Set()),[base,basePath]=useState(saved.base??'')
 const [files,set]=useState(initial),[path,select]=useState(saved.path??Object.keys(initial)[0]),[label,title]=useState(saved.label??name)
 const [sourceOnly,restrict]=useState(saved.sourceOnly??false),[importNote,report]=useState('')
 const [compact,fold]=useState(saved.compact??false)
 const [snapshot,setSnapshot]=useState(0)
 const [flow,setFlow]=useState(saved.flow??false)
 const [open,expand]=useState(saved.open??new Set()),[active,pick]=useState(saved.active??''),[query,search]=useState(saved.query??''),[detail,level]=useState(saved.detail??true),[assets,filter]=useState(saved.assets??false)
 const [input,edit]=useState(saved.input??'{}'),[steps,queue]=useState(saved.steps??[]),[log,print]=useState('Choose a source file. Run file uses its installed runtime. Python functions also support paths and tracing.')
 const [busy,wait]=useState(false),[modal,dialog]=useState(''),[value,type]=useState(''),[proposal,preview]=useState(null),[previous,undo]=useState(null)
 const [links,bind]=useState(saved.links??{}),[owner,focus]=useState(saved.owner??''),[dirty,mark]=useState(false)
 const folder=useRef(),upload=useRef(),add=useRef(),replace=useRef(),editor=useRef(),cache=useRef(new Map()),pending=useRef()
 const index=useMemo(()=>{
  const result=Object.create(null),next=new Map()
  for(const p of Object.keys(files).sort()){
   const old=cache.current.get(p)
   const root=old&&old.data===files[p]?old.root:analyze(p,files[p])
   next.set(p,{root,data:files[p]})
   result[p]=old?.prepared===files?root:dependencies(root,files)
  }
  cache.current=next
  return result
 },[files])
 const roots=useMemo(()=>[...new Set(Object.keys(index).flatMap(k=>k.split('/').slice(0,-1).map((_,i)=>k.split('/').slice(0,i+1).join('/')+'/')))], [index])
 const items=useMemo(()=>tree(index,query.toLowerCase(),assets),[index,query,assets])
 const root=index[path],data=files[path],binary=typeof data!=='string'
 const node=useMemo(()=>root&&flatten(root).find(n=>identity(n)===active)||root,[root,active])
 const {lang,choice,choose,extensions,error:modeError}=useLanguage(path,binary)
 const hasPython=Object.keys(files).some(p=>p.startsWith(base)&&p.endsWith('.py'))
 const fn=node?.kind==='function'&&node.qual&&path.endsWith('.py')?node:null
 const linked=links[owner]||[]
 function visit(n,toggle){
  const id=identity(n),next=new Set(open)
  if(toggle&&next.has(id))next.delete(id);else next.add(id)
  if(!toggle){
   setFlow(false)
   search('');filter(false);level(true)
   let dir=''
   for(const bit of n.path.split('/').slice(0,-1)){dir+=bit+'/';next.add(identity({kind:'folder',name:bit,path:dir}))}
   for(const item of flatten(index[n.path]))if(item.from<=n.from&&item.to>=n.to)next.add(identity(item))
  }
  expand(next)
  if(n.kind==='folder'){pick(id);return}
  select(n.path);pick(id)
  if(!assets&&n.kind==='file')focus('')
  if(n.kind==='function')focus(n.path+':'+(n.qual||n.name))
  pending.current=n
 }
 useEffect(()=>{
  const n=pending.current
  if(!n||binary||!visible)return
  pending.current=null
  const frame=requestAnimationFrame(()=>{
   document.querySelector('.repo .vertex.chosen')?.scrollIntoView({block:'nearest',inline:'nearest'})
   const v=editor.current
   if(!v)return
   const start=v.state.doc.line(Math.min(n.line,v.state.doc.lines)).from
   const delta=data.slice(0,n.from).split('\n').pop().length
   const anchor=Math.min(start+delta,v.state.doc.length)
   v.dispatch({selection:{anchor,head:n.kind==='file'?0:Math.min(v.state.doc.length,anchor+data.slice(n.from,n.to).replaceAll('\r\n','\n').length)},scrollIntoView:true})
  })
  return()=>cancelAnimationFrame(frame)
 },[path,active,open,visible])
 function saveGraph(g=draftGraph){
  stash(g)
  return shelf.save({agentScope,files,label,links,input,base,layout,path,graph:g,expanded:[...expanded]})
 }
 async function reopen(id){
  const snap=await shelf.read(id);report('')
  setAgentScope(snap.agentScope||id);commit(snap.files,snap.path);title(snap.label);bind(snap.links);edit(snap.input);basePath(snap.base)
  arrange(snap.layout);toggle(new Set(snap.expanded));stash(snap.graph);trace(!!snap.graph)
  expand(new Set());queryReset();queue([]);mark(false);shelf.say('Opened saved graph')
 }
 function queryReset(){search('');filter(false);focus('');pick('');level(false)}
 function commit(next,p=path){
  undo({agentScope,files,path,links,label,steps,layout,draftGraph,base});if(next!==files&&draftGraph&&Object.keys(next).length!==Object.keys(files).length)stash(null);shelf.say('');mark(true);set(next);select(p);preview(null)
 }
 function restore(){
  report('');expand(new Set());search('');filter(false)
  setAgentScope(previous.agentScope);basePath(previous.base);arrange(previous.layout);stash(previous.draftGraph);set(previous.files);select(previous.path);bind(previous.links);title(previous.label);queue(previous.steps);pick('');focus('');undo(null);mark(true)
 }
 async function job(action){
  wait(true)
  try{await action()}catch(e){print("Error: "+e.message)}finally{wait(false)}
 }
 const pickerTimer=useRef(),loading=useRef()
 const [includeGenerated,include]=useState(saved.includeGenerated??false),[previewPaths,showPaths]=useState(null)
 const recovery=useRecovery('repository',{agentScope,layout,draftGraph,tracing,expanded,base,path,label,sourceOnly,compact,flow,open,active,query,detail,assets,input,steps,links,owner,includeGenerated},files)
 useEffect(()=>{const leave=e=>{if(dirty&&recovery!=='Saved locally'){e.preventDefault();e.returnValue=''}};window.addEventListener('beforeunload',leave);return()=>window.removeEventListener('beforeunload',leave)},[dirty,recovery])
 function legacyPicker(){
  report('Choose a folder or drop it onto Studio.')
  clearTimeout(pickerTimer.current)
  pickerTimer.current=setTimeout(()=>report('No files received yet. You can drag the folder from File Explorer onto Studio.'),8000)
  folder.current.click()
 }
 function openFolder(){
  if(typeof window.showDirectoryPicker!=='function')return legacyPicker()
  report('Choose a folder to open. If the dialog fails, use Alternate picker or drag a folder here.')
  loadFolder(()=>window.showDirectoryPicker({mode:'read'}))
 }
 function dropFolder(e){
  e.preventDefault()
  if(busy)return
  const items=e.dataTransfer.items
  if(items.length!==1){report('Drop one folder at a time.');return}
  const item=items[0]
  loadFolder(()=>item.getAsFileSystemHandle?.()??item.webkitGetAsEntry?.())
 }
 function loadFolder(pickDirectory,list){
  if(loading.current)return
  clearTimeout(pickerTimer.current)
  const controller=new AbortController()
  loading.current=controller
  const {signal}=controller
  job(async()=>{
   try{
    const skipped=new Set()
    if(!list){
     const root=await pickDirectory()
     if(!root)throw Error('Drop one folder.')
     const progress=(n,paths=[])=>{report('Scanning '+root.name+' · '+n+' files');showPaths(paths)}
     progress(0)
     list=await collectFolder(root,progress,{signal,skipped,includeGenerated,sourceOnly})
    }else{
     if(!includeGenerated||sourceOnly)list=list.filter(f=>{
      if(!generatedPath(f.webkitRelativePath))return true
      skipped.add('generated folders')
      return false
     })
     if(!list.length)throw Error('No matching files. Check the folder filters.')
     showPaths(list.slice(0,12).map(f=>f.webkitRelativePath))
    }
    await importList(list,'folder',signal,skipped)
   }catch(err){
    report(signal.aborted||err.name==='AbortError'?'Folder selection cancelled.':'Could not open folder. '+err.message+' Current files unchanged.')
   }finally{loading.current=null;showPaths(null)}
  })
 }
 function readFolder(e){
  if(e.currentTarget.files.length)importFiles(e,'folder')
 }
 useEffect(()=>{
  const input=folder.current
  const cancel=()=>{clearTimeout(pickerTimer.current);report('No files received. Choose a nonempty folder or drag it onto Studio.')}
  input.addEventListener('cancel',cancel)
  return()=>{clearTimeout(pickerTimer.current);input.removeEventListener('cancel',cancel)}
 },[])
 function importFiles(e,mode){
  clearTimeout(pickerTimer.current)
  const list=Array.from(e.target.files);e.target.value=''
  if(mode==='folder'&&list.length)return loadFolder(null,list)
  if(list.length)job(()=>importList(list,mode))
 }
 async function importList(list,mode,signal,skipped){
   if(mode==='replace'){
    if(list[0].size>134217728)throw Error('Maximum file size is 128 MiB.')
    commit({...files,[path]:decode(new Uint8Array(await list[0].arrayBuffer()))});return
   }
   const name=mode==='folder'?(list[0].webkitRelativePath?.split('/')[0]||'Imported folder'):list[0].name.replace(/\.zip$/i,'')
   let incoming,summary
   try{
    const {entries,reason}=mode==='folder'?folderSelection(list,sourceOnly):{entries:list}
    let last=0
    const progress=n=>{
     if(n!==entries.length&&Date.now()-last<100)return
     last=Date.now()
     report('Reading '+name+' · '+n+' / '+entries.length+' files…')
     if(signal&&n)showPaths(entries.slice(Math.max(0,n-12),n).map(f=>f.webkitRelativePath))
    }
    progress(0)
    incoming=await readRepo(entries,mode==='folder',progress,signal)
    summary=reason?' · '+reason:''
    if(entries.length<list.length)summary+=' · '+(list.length-entries.length)+' excluded'
    if(skipped?.size)summary+=' · Skipped '+[...skipped].join(', ')
   }catch(err){report('Could not open '+name+'. '+err.message+' Current files unchanged.');throw err}
   if(!signal){setFlow(false);level(true)}
   let associations={}
   if(mode!=='add'&&typeof incoming[manifest]==='string'){
    try{
     const meta=JSON.parse(incoming[manifest])
     if(meta.format==='akki-links-v1'&&Object.keys(incoming).length>1){
      associations=Object.fromEntries(Object.entries(meta.links).filter(([k,a])=>Array.isArray(a)&&k.includes(':')).map(([k,a])=>[k,a.filter(p=>typeof p==='string'&&p!==manifest&&Object.hasOwn(incoming,p))]))
      delete incoming[manifest]
     }
    }catch{/* preserve foreign manifests as regular files */}
   }
   const keys=Object.keys(incoming)
   if(mode==='add'){
    if(keys.some(k=>Object.hasOwn(files,k))){report('File already exists. Use Replace.');throw Error('File already exists. Select the file and use Replace.')}
    commit({...files,...incoming},keys[0])
   }else{
    if(signal){
     const prepared=new Map()
     let last=0
     for(const k of keys){
      if(Date.now()-last>35){
       report('Indexing '+name+' · '+prepared.size+' / '+keys.length)
       showPaths(keys.slice(prepared.size,prepared.size+12))
       await new Promise(resolve=>setTimeout(resolve,0))
       last=Date.now()
      }
      signal.throwIfAborted()
      prepared.set(k,{prepared:incoming,data:incoming[k],root:dependencies(analyze(k,incoming[k]),incoming)})
     }
     cache.current=prepared
     setFlow(false);level(true)
    }
    const start=startFile(incoming)
    setAgentScope(crypto.randomUUID());commit(incoming,start)
    title(name);pending.current=null;setSnapshot(n=>n+1)
    bind(associations);stash(null);arrange({});focus('');queue([]);basePath('');toggle(new Set());search('');filter(false)
    const opened=new Set()
    let dir=''
    for(const bit of start.split('/').slice(0,-1)){
     dir+=bit+'/';opened.add(identity({kind:'folder',name:bit,path:dir}))
    }
    expand(opened)
   }
   report(name+' · '+keys.length+' imported'+summary)
   pick('');print('Imported '+keys.length+' files. Use Undo to restore the previous snapshot.')
 }
 function exportRepo(){
  const contents={...files}
  if(Object.values(links).some(a=>a.length)){
   if(Object.hasOwn(files,manifest))throw Error('Move '+manifest+' before exporting links.')
   contents[manifest]=JSON.stringify({format:'akki-links-v1',links},null,2)
  }
  download(label+'.zip',pack(contents))
  mark(false)
 }
 function run(mode,targets=[],selection=false){
  job(async()=>{
   const project=Object.fromEntries(Object.entries(files).filter(([p])=>p.startsWith(base)).map(([p,v])=>[p.slice(base.length),v]))
   let module=path.slice(base.length)
   if(mode==='script')fold(false)
   if(mode==='script'&&!path.startsWith(base))throw Error('Choose a file under the execution root.')
   if(selection){
    const v=editor.current
    const range=v.state.selection.main
    if(range.empty)throw Error('Select executable source in the editor.')
    const source=v.state.sliceDoc(range.from,range.to)
    const indent=v.state.doc.lineAt(range.from).text.match(/^\s*/)[0]
    module=module.slice(0,module.lastIndexOf('/')+1)+'_studio_selection.'+suffix(path)
    while(Object.hasOwn(project,module))module='_'+module
    project[module]=suffix(path)!=='py'?source:'import json,sys\nstate=json.load(sys.stdin)\n'+source.split('\n').map(line=>line.startsWith(indent)?line.slice(indent.length):line).join('\n')+'\nprint(json.dumps(state, default=str))'
   }
   const payload=encodeProject(project)
   const r=await api('python-studio','POST',{...payload,mode,module:mode==='suite'?'':module,steps:targets,input:mode==='suite'?{}:JSON.parse(input)})
   print((r.ok?'PASS':'FAIL')+' · '+r.ms+' ms\n'+r.log)
  })
 }
 useEffect(()=>{
  if(visible&&createFile){trace(false);capture(false);ask('New file');requestFile(false)}
 },[visible,createFile])
 function ask(mode){print("");type('');dialog(mode)}
 function submit(e){
  e.preventDefault()
  job(async()=>{
   if(modal==='New file'){
    validate(value)
    if(Object.hasOwn(files,value))throw Error('Path already exists')
    commit({...files,[value]:''},value);pick('');setFlow(false);filter(false);level(true);search('');focus('')
   }else if(modal==='Remove'){
    const next={...files};delete next[path]
    commit(next,Object.keys(next)[0]);pick('')
    bind(Object.fromEntries(Object.entries(links).map(([key,paths])=>[key,paths.filter(p=>p!==path)])))
   }else if(modal==='Rename function'){
    preview(renamePlan(index,files,fn,value))
   }else if(modal==='AI edit'){
    const source=data.slice(node.from,node.to)
    if(source.length>20000)throw Error('Select a smaller symbol for AI edit (20,000 characters maximum).')
    const result=await gemma('Return only the replacement '+lang.name+' '+node.kind+' source without Markdown. Preserve indentation. '+value+'\n'+source,new AbortController().signal)
    const code=result.replace(/^`{3}[\w.+#-]*\s*|\s*`{3}$/g,'').trimEnd()
    preview({[path]:data.slice(0,node.from)+code+data.slice(node.to)})
   }
   dialog('')
  })
 }
 const ctx={selected:node,open,active:active||identity(root),visit,index,detail,query,inspect:n=>{visit(n,false);setFlow(true)}}
 const currentStep=fn&&path.startsWith(base)?[moduleName(path.slice(base.length)),fn.qual]:null
 function accept(){
  commit({...files,...proposal});pick('');queue([])
  if(fn&&proposal[path]){
   const renamed=flatten(analyze(path,proposal[path])).find(n=>n.kind==='function'&&n.from===fn.from)
   if(renamed&&renamed.qual!==fn.qual){
    const before=path+':'+fn.qual,after=path+':'+renamed.qual
    const next={...links,[after]:links[before]||[]};delete next[before]
    bind(next);focus(after)
   }
  }
 }
 const compatible=Object.keys(files).length<=48&&Object.keys(files).every(k=>/^[a-zA-Z_]\w{0,60}\.(py|json|txt|csv|md|yaml|yml|xml|tsv|sql|toml|jsonl)$/.test(k)&&typeof files[k]==='string')&&Object.values(files).join('').length<=150000
 return <main onDragOver={e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault()}} onDrop={dropFolder} className={compact?"repo folded":"repo"} style={visible?{}:{display:'none'}}>
 {requests&&<Requests index={index} visit={(n,t)=>{trace(false);visit(n,t)}} close={()=>capture(false)}/>}
 {tracing&&<TraceView onSnapshot={stash} project={label} applyEdit={(k,v)=>{commit({...files,[k]:v},k);trace(false);pick('');print('Applied model edit to draft. Review and run tests.')}} restored={draftGraph} saveGraph={saveGraph} notice={shelf.notice} index={index} files={files} base={base} entry={fn?path+':'+fn.qual:owner} input={input} edit={edit} close={g=>{stash(g);trace(false)}} source={(n,g)=>{stash(g);trace(false);visit(n,false)}}/>}
 <header className="repoHead">
 <StudioBar repository switchView={back} name={label} setName={title} status={recovery}> <Chat agent={{instance:agentScope,disabled:busy,project:label,scope:'repository:'+agentScope,files:files,path:path,applyBatch:changes=>{commit({...files,...changes},Object.keys(changes)[0]);pick('');setFlow(false);filter(false);level(true)},apply:(p,text)=>{commit({...files,[p]:text},p);pick('');setFlow(false);filter(false);level(true)}}} project={label} view={'Repository → '+(flow?'Flow':assets?'Artifacts':detail?'Files':'Map')+' · '+Object.keys(files).length+' files · '+lang.name+' · '+(lang.runner||'editor only')} key={snapshot} path={path+(node?.kind==='function'?' / '+node.name:'')} source={binary?null:data.slice(node?.from??0,node?.to??data.length)} meta={'Local imports: '+(root.refs||[]).join(', ')}/></StudioBar>
 <div className="fileBar">
 <button onClick={()=>capture(true)}><Activity/>App requests</button>
 <button disabled={busy||!hasPython} title="Python runtime tracing. Use Flow for static code navigation." onClick={()=>trace(true)}><Workflow/>Execution graph</button> <button disabled={busy} onClick={()=>saveGraph()}><Save/>Save graph</button>
 <select aria-label="Saved graphs" value="" disabled={busy} onChange={e=>{const id=e.target.value;if(id)job(()=>reopen(id))}}><option value="">Saved graphs ({shelf.saved.length})</option>{[...shelf.saved].reverse().map(k=><option key={k}>{k}</option>)}</select><div className="spacer"/>
 {studioFiles!==initial&&studioFiles!==files&&<button disabled={busy} onClick={()=>{setAgentScope(crypto.randomUUID());commit(studioFiles,Object.keys(studioFiles)[0]);focus('');pick('');bind({});queue([]);basePath('')}}>Load Studio draft</button>}
 <label title="Import source and common manifests only, skipping dependencies, build output and binaries"><input type="checkbox" checked={sourceOnly} onChange={e=>restrict(e.target.checked)}/>Source only</label>
 <label title="Include dependencies, build outputs and Git metadata"><input type="checkbox" disabled={busy||sourceOnly} checked={includeGenerated&&!sourceOnly} onChange={e=>include(e.target.checked)}/>Include generated</label>
 <button disabled={busy} onClick={openFolder} title="Or drop a folder anywhere in Studio"><FolderOpen/>Open folder</button>
 {typeof window.showDirectoryPicker==='function'&&<button disabled={busy} onClick={legacyPicker}>Alternate picker</button>}
 <button disabled={busy} onClick={()=>upload.current.click()}><FileArchive/>Open ZIP / files</button>
 <button disabled={busy||!previous} onClick={restore}><Undo2/>Undo</button>
 {apply&&compatible&&<button disabled={busy} onClick={()=>{if(apply(files,label)!==false)back()}}>Apply to Studio</button>}
 <button disabled={busy} onClick={()=>job(exportRepo)}><Download/>Export ZIP</button>
</div>
 <input hidden type="file" multiple webkitdirectory="" ref={folder} onInput={readFolder} onChange={readFolder}/>
 <input hidden type="file" multiple ref={upload} onChange={e=>importFiles(e,'open')}/>
 <input hidden type="file" multiple ref={add} onChange={e=>importFiles(e,'add')}/>
 <input hidden type="file" ref={replace} onChange={e=>importFiles(e,'replace')}/>
 </header>
 <section>
 <article>{importNote&&<div role="status" className="mapInfo">{importNote}{previewPaths?<button onClick={()=>loading.current?.abort()}>Cancel</button>:<button onClick={()=>report('')}>×</button>}</div>}<nav><button className={!flow&&!detail&&!assets?'tab':''} onClick={()=>{setFlow(false);level(false);filter(false)}} title="High-level dependencies"><Network/>Map</button>
 <button className={!flow&&detail&&!assets?'tab':''} onClick={()=>{setFlow(false);level(true);filter(false)}} title="Files and low-level details"><Files/>Files</button>
 <button className={flow?'tab':''} onClick={()=>{filter(false);setFlow(true)}}><GitBranch/>Flow</button>
 <button className={assets?'tab':''} onClick={()=>{setFlow(false);filter(!assets)}}><Boxes/>Artifacts</button>
 <span>{Object.keys(files).length} files</span></nav>
 <nav><input type="search" aria-label="Search repository" placeholder="Find a path or symbol" value={query} onChange={e=>search(e.target.value)}/>
 <button onClick={()=>{expand(new Set());toggle(new Set())}}>Collapse</button><button onClick={()=>ask('New file')}>+ File</button><button disabled={busy} onClick={()=>add.current.click()}>Upload</button></nav>
 <div className="projectPath"><FolderOpen size={15}/><strong>{label}</strong><span>{previewPaths?'Importing…':path}</span></div>
 {previewPaths?<div className="tree" aria-busy="true"><progress aria-label="Loading folder"/>{previewPaths.map(p=><div key={p} className="scanPath">{p}</div>)}</div>:flow?<SourceFlow files={files} index={index} visit={visit} query={query} selected={root&&flatten(root).find(n=>n.kind==='function'&&identity(n)===active)}/>:!detail&&!assets?<DependencyMap files={files} layoutPositions={layout} arrange={arrange} items={items} index={index} links={links} active={path} visit={visit} expanded={expanded} toggle={p=>toggle(new Set([...expanded,p]))}/>:<div key={snapshot} className="tree"><Branch items={items} ctx={ctx}/>{!items.length&&<p>No matching files</p>}</div>}
 <footer>{flow?'Expand calls to follow arguments. Open source to edit.':assets?'Choose a file to preview, replace or link.':detail?'Expand a function to inspect its logic. ↗ follows a reference.':'Click a folder to expand it or a file to open its LLD.'}</footer>
 </article>
 <article>
 <nav><FileCode2/><strong title={path}>{path}</strong><span/>
 <button onClick={()=>download(path.split('/').pop(),raw(data))}>Download</button>
 <button disabled={busy} onClick={()=>replace.current.click()}>Replace</button>
 <button disabled={busy||Object.keys(files).length===1} onClick={()=>ask('Remove')}>Remove</button></nav>
 <nav>
 {!binary&&<><select aria-label="Syntax language" title="Change syntax highlighting. Execution follows the filename." value={choice} onChange={e=>choose(e.target.value)}>
 <option value="">Auto · {detect(path).name}</option><option>Plain text</option>{modes.map(m=><option key={m}>{m}</option>)}</select>
 <small>{modeError?'Highlighting unavailable':lang.runner||'Editor only · no runtime'}</small>
 {!currentStep&&['file','function','class'].includes(node.kind)&&<button disabled={busy} onClick={()=>ask('AI edit')}>AI edit</button>}</>}
 {currentStep&&<><button onClick={()=>run('pipeline',[currentStep])} disabled={busy}>Run function</button>
 <button onClick={()=>{stash(null);trace(true)}}>Trace calls</button><button onClick={()=>queue([...steps,currentStep])}>+ Path</button>
 {!fn.qual.includes('.')&&<button onClick={()=>ask('Rename function')}>Rename</button>}
 <button onClick={()=>ask('AI edit')}>AI edit</button></>}
 {!binary&&lang.runner&&<button disabled={busy} onClick={()=>run('script')}>Run file</button>}
 {!binary&&lang.runner&&<button disabled={busy} title="Run the selection in a separate script with JSON on standard input" onClick={()=>run('script',[],true)}>Run selection</button>}
 {owner&&assets&&items.length>0&&!detect(path).structured&&<button onClick={()=>{mark(true);bind({...links,[owner]:linked.includes(path)?linked.filter(p=>p!==path):[...linked,path]})}}>{linked.includes(path)?'Unlink':'Link'} · {owner}</button>}
 {node?.kind!=='file'&&<small>{node?.signature||node?.name}</small>}
 {node?.kind==='file'&&lang.structured&&<small>{root.refs.length} local imports · {flatten(root).filter(n=>n.kind==='function').length} functions</small>}
 </nav>
 {root.warning&&<div className="warning">{root.warning}</div>}
 {linked.length>0&&<nav>Linked to {owner}{linked.map(f=><button key={f} onClick={()=>visit(index[f],false)}>{f}</button>)}</nav>}
 {data===''&&<div className="mapInfo">Empty file · {path}</div>}
 {binary?<Binary path={path} data={data}/>:<div className="code"><CM key={snapshot+':'+path} theme={oneDark} height="100%" extensions={extensions} value={data} editable={!busy&&!proposal}
 onCreateEditor={v=>editor.current=v} onChange={v=>{if(v!==data)commit({...files,[path]:data.includes('\r\n')?v.replaceAll('\n','\r\n'):v})}}/></div>}
 <footer>{shelf.notice||(dirty?'Draft · save or export':'Repository snapshot')}<span>Local browsing · runs send project files to the sandbox</span></footer>
 </article>
 </section>
 <article className="runDock"><nav><button aria-label="Toggle execution console" aria-expanded={!compact} onClick={()=>fold(!compact)}>{compact?<ChevronUp/>:<ChevronDown/>}</button><Terminal/><b>Execution</b>{roots.length>0&&<select aria-label="Execution root" style={{maxWidth:150}} value={base} onChange={e=>{stash(null);basePath(e.target.value);queue([])}}><option value="">Repo root</option>{roots.map(p=><option key={p}>{p}</option>)}</select>}<input aria-label="Repository JSON input" value={input} onChange={e=>edit(e.target.value)}/>
 <button disabled={busy||!steps.length} onClick={()=>run('pipeline',steps)}>Run path</button>
 <button disabled={busy||!hasPython} title="Run pytest under the execution root" onClick={()=>run('suite')}>Test Python</button></nav>
 {steps.length>0&&<nav>{steps.map(([mod,fn],i)=><React.Fragment key={i}>{i?'→':''}<button title="Remove from path" onClick={()=>queue(steps.filter((_,j)=>j!==i))}>{mod}.{fn} ×</button></React.Fragment>)}<button onClick={()=>queue([])}>Clear</button></nav>}
 <pre>{busy?'Working…':log}</pre></article>
 {modal&&<div className="shade"><form onSubmit={submit}><b>{modal}</b>{log.startsWith('Error:')&&<p>{log}</p>}
 {modal==='Remove'?<p>Remove {path} from this snapshot?</p>:<input required autoFocus aria-label={modal} value={value} placeholder={modal==='New file'?'src/main.ts, Main.java, app.rb…':modal==='Rename function'?'New identifier':'Describe your change'} onChange={e=>type(e.target.value)}/>}
 <small>{modal==='New file'?(value?detect(value).name+' · '+(detect(value).runner||'Editor only'):'Use a filename with an extension. Choose the highlighting mode in the editor.') :modal==='Rename function'?'Review direct imports and calls. Dynamic references and shadowing require manual checks.':modal==='AI edit'?'Sends the selected source to the active model. Review the diff before applying.':''}</small>
 <footer><button type="button" onClick={()=>dialog('')}>Cancel</button><button disabled={busy} className="primary">{modal==='Remove'?'Remove file':'Continue'}</button></footer></form></div>}
 {proposal&&<div className="shade"><div className="review"><b>Review changes</b><pre>{Object.entries(proposal).map(([k,v])=>createPatch(k,files[k],v)).join('\n')}</pre>
 <footer><button onClick={()=>preview(null)}>Discard</button><button className="primary" onClick={accept}>Apply changes</button></footer></div></div>}
 </main>
}
