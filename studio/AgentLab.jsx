import React,{useEffect,useRef,useState,useMemo} from 'react'

import {Orbit,Server,History,SlidersHorizontal,NotebookPen,ArrowUpRight,X,Play,Pause} from 'lucide-react'
import {createPatch} from 'diff'
import {api} from './api.mjs'
import {chatPrefix} from './guide.mjs'
import {agentStore,fingerprint} from './agentStore.mjs'
import {collectMemory,specialties,verification,allowedFiles,initialProfile,descriptions,revise,begin,advance,event,replacement,sandboxRequest,model} from './agent.mjs'
import './agents.css'

export default function AgentLab({project,scope,path,files,applyBatch,apply,close,disabled,question}){
 const [inspect,protect]=useState(false)
 const [auto,automate]=useState(false)
 const key=chatPrefix()+scope
 const [page,go]=useState('Mission'),[data,update]=useState(null),[profile,configure]=useState(initialProfile)
 const [goal,write]=useState(question),[note,type]=useState(''),[busy,wait]=useState(false),[error,fail]=useState(''),[online,status]=useState('Checking GPU…')
 const [id,select]=useState(''),controller=useRef(),current=useRef(),draft=useRef(files),dialog=useRef()
 const sources=useMemo(()=>allowedFiles(files),[files])
 draft.current=files
 useEffect(()=>{

  agentStore(key).then(db=>{
   current.current=db;update(db);configure(db.versions.at(-1)||initialProfile)
   select(question?'':db.runs[0]?.id||'')
  }).catch(e=>fail(e.message))
  api('studio-model').then(s=>status(s.ready&&s.model===model?'GPU '+s.gpu+' online':'Unavailable')).catch(()=>status('Unavailable'))
  return ()=>controller.current?.abort()
 },[])
 const run=data?.runs.find(x=>x.id===id),pending=run?.pending
 const latest=data?.versions.at(-1)
 const save=async patch=>{
  if(key!==chatPrefix()+scope)throw Error('Account changed. Reopen Ask AI.')
  const db=await agentStore(key,{...current.current,...patch})
  current.current=db;update(db)
 }
 async function saveRun(r){
  const memory=collectMemory(current.current.memory,current.current.runs.find(prev=>prev.id===r.id),r)
  await save({memory,runs:[r,...current.current.runs.filter(x=>x.id!==r.id)]})
  select(r.id)
  return r
 }
 async function work(fn){
  if(busy)return
  fail('');wait(true)
  const ctl=new AbortController();controller.current=ctl
  try{await fn(ctl.signal)}catch(e){fail(ctl.signal.aborted?'Paused. Resume from the last recorded action.':e.message)}finally{wait(false)}
 }
 async function execute(r,signal,source=sources){
  try{
   await advance(r,source,(goal,signal)=>api('studio-model','POST',{goal},signal),signal,saveRun,(payload,s)=>api('python-studio','POST',payload,s))
  }catch(e){
   const recent=current.current.runs.find(x=>x.id===r.id)||r
   await saveRun({...recent,status:'Paused'})
   throw e
  }
 }
 async function version(settings=profile){
  const versions=revise(current.current.versions,settings)
  await save({versions});configure(versions.at(-1))
  return versions.at(-1)
 }
 function start(target=goal,automatic=auto,restricted=inspect){
  work(async signal=>{
   const v=latest||await version()
   const r=begin(v,target,path,data.notes)
   r.memory=Object.fromEntries(Object.entries(data.memory||{}).map(([role,entries])=>[role,entries.map(e=>e.text)]))
   r.auto=automatic
   r.inspect=r.inspect||restricted
   r.workspace=scope.startsWith('workspace:')
   r.excluded=Object.keys(files).filter(p=>!Object.hasOwn(sources,p))
   r.hash=await fingerprint(sources)
   await saveRun(r);write('')
   await execute(r,signal)
  })
 }
 async function verify(){
  if(await fingerprint(sources)!==run.hash)throw Error('Source changed since this run. Start a new mission to inspect the current draft.')
 }
 function resume(){
  work(async signal=>{
   await verify()
   const r=note.trim()?event(run,'feedback',note.trim()):run
   type('')
   await execute(r,signal)
  })
 }
 function acceptDraft(){
  work(async signal=>{
   await verify()
   signal.throwIfAborted()
   if(draft.current!==files||Object.keys(run.staged).some(p=>Object.hasOwn(files,p)&&!Object.hasOwn(sources,p)))throw Error('Files changed. Review a fresh run.')
   if(verification(run)!=='Passed'||run.status!=='For review')throw Error('Complete verification before applying')
   applyBatch(run.staged)
   await saveRun({...run,status:'Applied'})
  })
 }
 function approve(yes){
  work(async signal=>{
   await verify()
   let source=sources,r={...run,pending:null,status:'Paused'}
   const {tool,args,purpose}=pending
   if(!yes)r=event(r,'declined','New '+tool+' proposal declined: '+purpose+'. Earlier approvals still stand.',{path:args.path})
   else if(tool==='browse'){
    const page=await api('studio-browse','POST',{session:run.id,...args},signal)
    const links=page.items.map(x=>({url:x.url,title:x.label}))
    const excerpt=page.title+' '+page.url+' · offset '+page.offset+' of '+page.length+(args.find?' · match '+page.match:'')+'\n'+page.text
    r=event(r,'browse',excerpt,{purpose,page,links:links.slice(0,8),provider:'Browser',query:page.title,evidence:!!page.text})
   }
   else if(tool==='research'){
    const links=await api('studio-research','POST',{provider:args.provider,query:args.query},signal)
    r=event(r,'research',links.length?JSON.stringify(links):'No matching results',{purpose,links,query:args.query,provider:args.provider,evidence:links.length>0})
   }
   else if(tool==='patch'){
    const text=replacement(pending,sources)
    source={...sources,[args.path]:text}
    if(draft.current!==files)throw Error('Draft changed. Review again.')
    r.hash=await fingerprint(source)
    signal.throwIfAborted()
    apply(args.path,text)
    r=event(r,tool,'APPROVED and applied exactly once. Re-read the updated source. No tests implied.',{purpose,path:args.path,evidence:true,before:args.before,after:args.after})
   }else{
    await saveRun(event({...r,status:'Interrupted'},'execution requested',tool+' approved. If interrupted, check results before retrying.',{path:args.path}))
    const result=await api('python-studio','POST',sandboxRequest(pending,source),signal)
    r=event(current.current.runs[0],tool,(result.ok?'PASS':'FAIL')+' · '+result.ms+' ms\n'+result.log.slice(0,5000),{purpose,path:args.path,evidence:true,passed:result.ok})
   }
   await saveRun({...r,status:'Paused'})
   await execute(r,signal,source)
  })
 }
 const leave=()=>{if(busy)controller.current?.abort();else close()}
 const locked=disabled||busy||!data
 const nav=[['Mission',Orbit],['History',History],['Stage',Server],['Profile',SlidersHorizontal],['Memory',NotebookPen]]
 const patch=pending?.tool==='patch'&&sources[pending.args.path]
 const review=patch&&patch.includes(pending.args.before)?createPatch(pending.args.path,patch,patch.replace(pending.args.before,()=>pending.args.after)):''
 return <section className="agentLab" ref={dialog}  aria-label="Build">
 <div className="aTop"><Orbit/><b>Build</b><span>{project}</span><small>{online}</small><button onClick={leave} aria-label={busy?'Pause agent':'Back to chat'}><X/></button></div>
 <div className="aTabs">{nav.filter(([title])=>page!=='Mission'||title==='History'||title==='Stage'||title==='Profile').map(([title,Icon])=><button disabled={busy} aria-pressed={page===title} key={title} onClick={()=>{go(title);type('')}}><Icon/>{title==='History'?'Runs':title==='Profile'&&page==='Mission'?'Settings':title}</button>)}</div>
 <div className="aScroll">
 {error&&<p role="alert">{error}</p>}
 {page==='Mission'&&<>
 <div className="aHero"><div className="aOrbit"><Orbit/></div><div><small>QWEN4 · 35B · Q8_0</small><h2>{run?.profile.name||latest?.name||initialProfile.name}</h2><span>{path} · {Object.keys(sources).length} text files</span></div>
 {run&&<button disabled={busy} onClick={()=>{select('');type('');fail('')}}>+ New mission</button>}</div>
 {!run?<><label>What should we build or investigate?<textarea rows={4} maxLength={1500} value={goal} onChange={e=>write(e.target.value)} placeholder="Describe a goal and how you’ll judge the result…"/></label>
 <label className="aAuto"><input type="checkbox" checked={inspect} onChange={e=>protect(e.target.checked)}/> Inspection only · block file changes</label>
 <label className="aAuto"><input type="checkbox" checked={auto} onChange={e=>automate(e.target.checked)}/> {inspect?'Allow automatic sandbox checks':'Build and test automatically in a separate draft'}</label>
 <p>{auto?'Describe your idea or an existing issue. Qwen can create files, edit code and run sandbox checks until the call limit. Review the combined diff before applying.':'Enable automatic drafts to build from an idea. Otherwise review each edit and execution.'}</p>
 {latest&&['graph','create','research','delegate','browse','design'].some(t=>!latest.tools.includes(t))&&<p>Optional capabilities available. <button disabled={locked} onClick={()=>work(()=>version({...latest,budget:Math.max(16,latest.budget),tools:[...latest.tools,'graph','create','design','research','delegate','browse']}))}>Enable graph traversal, creation, design, research, browsing and specialists · minimum 16 calls</button></p>}
 <div className="aRow"><small>{online}</small><button className="aGo" disabled={locked||!goal.trim()} onClick={()=>start()}>Start <ArrowUpRight/></button></div>
 <p>Enabled tools can send source excerpts to your paired model. Common secret paths and binaries are excluded. Review your files for embedded secrets. Public research queries always require your approval.</p>
 <details><summary>Tools and success criteria</summary><div className="aGrid"><div><small>TOOL ACCESS</small><p>{(latest||initialProfile).tools.join(' · ')||'No tools'}</p></div><div><small>SUCCESS CRITERIA</small><p>{(latest||initialProfile).criteria}</p></div></div></details></>:<>
 <div className="aRow"><b>{busy?'Working…':run.status==='Running'?'Interrupted':run.status}</b><small>v{run.profile.version} · {run.calls}/{run.profile.budget} model calls</small>{busy&&<button onClick={leave}><Pause/>Pause</button>}</div>
 <div className="aBudget" aria-label="Model call budget">{Array.from({length:run.profile.budget},(_,i)=><i className={i<run.calls?'used':''} key={i}/>)}</div>
 <h3>{run.goal}</h3>
 <small>{run.inspect?'Inspection only · ':''}{(run.promptChars||0).toLocaleString()} prompt characters across calls</small>
 {run.activeSpecialist&&<p>{busy?'Working':'Interrupted'} · {run.activeSpecialist.role} · {run.activeSpecialist.goal}</p>}
 {run.events.filter(e=>e.specialist).map(e=><details key={e.id} className="aReview"><summary>{e.specialist.role} · {e.specialist.status} · {e.specialist.calls} calls</summary>
 <p>{e.specialist.goal}</p><pre>{e.text}</pre>{e.specialist.events.map(o=><details key={o.id}><summary>#{o.id} {o.kind} {o.path}</summary><pre>{o.text}</pre></details>)}</details>)}
 {run.events.filter(e=>e.page).map(e=><details key={e.id}><summary>Page view · {e.page.title}</summary><a href={e.page.url} target="_blank" rel="noreferrer">{e.page.url}</a><img style={{width:'100%'}} alt={e.page.title} src={'data:image/jpeg;base64,'+e.page.frame}/><pre>{e.page.text}</pre></details>)}
 {run.auto&&<div className="aReview"><strong>Draft checks · {verification(run)}</strong>
 {Object.entries(run.staged||{}).map(([p,text])=><details key={p}><summary>{p}</summary><pre>{createPatch(p,run.events.find(e=>e.path===p&&['patch','create'].includes(e.kind))?.before??'',text)}</pre></details>)}
 {run.status==='For review'&&verification(run)==='Passed'&&run.staged&&<button disabled={locked} className="aGo" onClick={acceptDraft}>Apply reviewed files</button>}</div>}
 {run.events.filter(e=>e.kind==='design').map(e=><details key={e.id}><summary>Design · {e.purpose}</summary><pre>{e.text}</pre></details>)}
 {run.events.filter(e=>e.links).map(e=><div key={e.id}><strong>#{e.id} · {e.provider} · {e.query}</strong>{e.links.map((x,i)=><p key={i}><a href={x.url} target="_blank" rel="noreferrer">{x.title}</a> {x.excerpt}</p>)}</div>)}
 {run.plan.length>0&&<ol>{run.plan.map((item,i)=><li key={i}>{item}</li>)}</ol>}
 {pending&&<div className="aReview"><b>Approval requested · {pending.tool}</b><p>{pending.purpose}</p>
 <pre>{pending.tool==='patch'?review||'Source no longer matches':JSON.stringify(pending.args,null,2)}</pre>
 {pending.tool==='browse'&&<p>Opens a public site in a separate browser session. Page text will be sent to Qwen. Decline private addresses or sensitive queries.</p>}
 {pending.tool==='research'&&<p>Only this query is sent to the named public provider. Decline if it contains private details.</p>}
 {['run','pytest'].includes(pending.tool)&&<p>Runs the current text project in the isolated worker. Binary files and common secret paths are excluded.</p>}
 <div className="aRow"><button disabled={busy} onClick={()=>approve(false)}>Decline</button><button disabled={locked||pending.tool==='patch'&&!review} className="aGo" onClick={()=>approve(true)}>{pending.tool==='patch'?'Apply to draft':pending.tool==='browse'?'Approve navigation':pending.tool==='research'?'Send public query':'Approve execution'}</button></div></div>}
 {run.events.at(-1)?.kind==='report'&&<div className="aReport"><small>MODEL REPORT · REVIEW REQUIRED</small><pre>{run.events.at(-1).text}</pre><p>Evidence {run.events.at(-1).citations.map(n=>'#'+n).join(', ')}</p></div>}
 {run.events.at(-1)?.kind==='question'&&<p>{run.events.at(-1).text}</p>}
 {!pending&&!busy&&run.status!=='Applied'&&run.calls<run.profile.budget&&<div className="aRow"><input aria-label="Feedback" value={note} maxLength={600} placeholder="Add feedback or redirect the next step" onChange={e=>type(e.target.value)}/><button disabled={locked||run.status==='Needs input'&&!note.trim()} onClick={resume}><Play/>Resume</button></div>}
 {!pending&&!busy&&<button disabled={locked} title="Start a fresh run with the same goal, current draft and latest saved settings" onClick={()=>start(run.goal,run.auto,run.inspect)}>Rerun on current draft</button>}
 <h4>Action history</h4>
 {[...run.events].reverse().map(e=><details className="aEvent" key={e.id}><summary>#{e.id} · {e.kind} · {e.purpose||e.text.slice(0,65)}</summary><small>{new Date(e.time).toLocaleString()} {e.path}</small><pre>{e.text}</pre>{e.before&&<pre>− {e.before}{'\n'}+ {e.after}</pre>}</details>)}
 <details><summary>Run settings · v{run.profile.version}</summary><pre>{JSON.stringify({model,profile:run.profile,notes:run.notes,sourceFingerprint:run.hash},null,2)}</pre></details>
 </>}
 </>}
 {page==='Stage'&&<Staging/>}
 {page==='Profile'&&<><h2>Agent profile</h2><p>Save a version for future missions. Active missions keep their original settings.</p>
 {['name','persona','criteria'].map(k=><label key={k}>{k==='criteria'?'Success criteria':k==='persona'?'Persona and instructions':'Agent name'}<textarea rows={k==='name'?1:3} maxLength={k==='name'?64:1000} value={profile[k]} onChange={e=>configure({...profile,[k]:e.target.value})}/></label>)}
 <label>Model calls per mission · {profile.budget}<input type="range" min="1" max="24" value={profile.budget} onChange={e=>configure({...profile,budget:Number(e.target.value)})}/></label>
 <div className="aGrid">{Object.entries(descriptions).map(([key,description])=><label key={key}><input type="checkbox" checked={profile.tools.includes(key)} onChange={e=>configure({...profile,tools:e.target.checked?[...profile.tools,key]:profile.tools.filter(x=>x!==key)})}/>{key}<small>{description}</small></label>)}</div>
 <button className="aGo" disabled={locked} onClick={()=>work(async()=>{await version();select('');go('Mission')})}>Save version {(latest?.version||0)+1}</button>
 {data?.versions.slice().reverse().map(v=><details key={v.version}><summary>v{v.version} · {v.name} · {new Date(v.time).toLocaleString()}</summary><pre>{JSON.stringify(v,null,2)}</pre><button onClick={()=>{configure(v);dialog.current.querySelector('.aScroll').scrollTop=0}}>Restore into editor</button></details>)}</>}
 {page==='Memory'&&<><h2>Specialist memory</h2><p>Each role keeps its last four completed reports for this project. Verify findings against current files.</p>
 {Object.entries(specialties).map(([role,description])=><details key={role}><summary>{role} · {data?.memory?.[role]?.length||0} reports</summary><p>{description}</p>{data?.memory?.[role]?.map(m=><p key={m.id}>{m.text}</p>)}<button disabled={locked} onClick={()=>work(()=>save({memory:{...data.memory,[role]:[]}}))}>Clear {role} memory</button></details>)}
 <h2>Project memory</h2><p>Pinned notes are carried into future missions. Runs keep a snapshot of the notes they used.</p><textarea rows={4} maxLength={400} placeholder="Add a project constraint or verified decision" value={note} onChange={e=>type(e.target.value)}/><button disabled={locked||!note.trim()||data.notes.length>=8} onClick={()=>work(async()=>{await save({notes:[...data.notes,note.trim()]});type('')})}>Pin note · {data?.notes.length}/8</button>
 {data?.notes.map((n,i)=><div className="aRow" key={i}><p>{n}</p><button disabled={busy} onClick={()=>work(()=>save({notes:data.notes.filter((_,j)=>j!==i)}))}>Forget</button></div>)}</>}
 {page==='History'&&<><h2>Mission history</h2><p>Saved in this browser for this project. Open a run to review evidence or continue it.</p>{data?.runs.map(r=><button className="aHistory" key={r.id} onClick={()=>{select(r.id);go('Mission')}}>{r.goal}<small>v{r.profile.version} · {r.status} · {new Date(r.started).toLocaleString()}</small></button>)}{!data?.runs.length&&<p>No missions yet.</p>}</>}
 </div></section>
}

function Staging(){
 const [count,setCount]=useState(2),[health,setHealth]=useState(''),[checking,setChecking]=useState(false)
 const url='http://127.0.0.1:8791/'
 async function probe(){
  setChecking(true)
  try{
   const start=performance.now()
   const ids=await Promise.all(Array.from({length:12},async()=>{
    const res=await fetch(url+'index.html',{method:'HEAD',cache:'no-store',signal:AbortSignal.timeout(6000)})
    const id=res.headers.get('X-Replica')
    if(!res.ok||!id)throw Error('No staging replica header')
    return id
   }))
   setHealth('12 successful probes in '+Math.round(performance.now()-start)+' ms · '+new Set(ids).size+' replicas observed · '+[...new Set(ids)].join(', '))
  }catch{setHealth('Cannot reach staging. Check Docker and the gateway on port 8791.')}
  finally{setChecking(false)}
 }
 return <><h2>Local staging</h2><p>Serve a built static site through a load balancer. The build must contain index.html. Server code and unsaved editor drafts are excluded.</p>
 <div className="aReview"><a href={url} target="_blank" rel="noreferrer">Open staging ↗</a><p role="status">{health}</p><button disabled={checking} onClick={probe}>{checking?'Checking…':'Check replicas'}</button></div>
 <label>Replicas · {count}<input type="range" min="1" max="6" value={count} onChange={e=>setCount(Number(e.target.value))}/></label>
 <p>Run in PowerShell at the AKKI repository root. Deploy defaults to the Studio build. Add -Build with your own compiled output folder to stage another site.</p>
 {['deploy','scale','rollback','status','stop'].map(op=>{
  const command='./studio/stage.ps1 '+op+(['deploy','scale'].includes(op)?' -Replicas '+count:'')
  return <div key={op} className="aRow"><code>{command}</code><button onClick={()=>navigator.clipboard.writeText(command).then(()=>setHealth('Copied '+op+' command.'),()=>setHealth('Copy the command manually.'))}>Copy</button></div>
 })}</>
}
