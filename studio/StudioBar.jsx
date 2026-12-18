import React,{useEffect,useRef,useState} from 'react'
import {Orbit} from 'lucide-react'
import {chatPrefix} from './guide.mjs'

let db,key
export async function resumeTab(){
 try{
  const account=chatPrefix()
  const slot='akki.studio.tab.'+account
  let tab=sessionStorage.getItem(slot)
  if(!tab||performance.getEntriesByType('navigation')[0]?.type==='navigate')sessionStorage.setItem(slot,tab=crypto.randomUUID())
  key=slot+tab
  db=await new Promise((resolve,reject)=>{
   const req=indexedDB.open('akki-tab-recovery',1)
   req.onupgradeneeded=()=>req.result.createObjectStore('drafts')
   req.onerror=()=>reject(req.error)
   req.onsuccess=()=>resolve(req.result)
  })
  const tx=db.transaction('drafts','readwrite'),store=tx.objectStore('drafts')
  const cursor=store.openCursor()
  cursor.onsuccess=()=>{const c=cursor.result;if(c){if(Date.now()-c.value.time>86400000)c.delete();c.continue()}}
  const get=k=>new Promise((resolve,reject)=>{
   const req=store.get(key+k)
   req.onsuccess=()=>resolve(req.result&&Date.now()-req.result.time<=86400000?req.result.data:undefined)
   req.onerror=()=>reject(req.error)
  })
  const [workspace,repository,files]=await Promise.all([get('workspace'),get('repository'),get('files')])
  return {workspace,repository:repository&&files&&Object.hasOwn(files,repository.path)?{...repository,files}:null}
 }catch{db=null;return {}}
}
export function useRecovery(kind,data,files){
 const [status,set]=useState('Saving…')
 const last=useRef(),version=useRef(0)
 useEffect(()=>{
  if(!db){set('Recovery off');return}
  const id=++version.current
  set('Saving…')
  let saved=false
  function write(){
   if(saved)return
   saved=true
   try{
    const tx=db.transaction('drafts','readwrite'),store=tx.objectStore('drafts')
    const put=(k,d)=>store.put({time:Date.now(),data:d},key+k)
    put(kind,data)
    if(files&&last.current!==files)put('files',files)
    tx.oncomplete=()=>{last.current=files;if(id===version.current)set('Saved locally')}
    tx.onabort=()=>{if(id===version.current)set('Recovery failed · export ZIP')}
   }catch{set('Recovery failed · export ZIP')}
  }
  const timer=setTimeout(write,180)
  window.addEventListener('pagehide',write)
  return ()=>{clearTimeout(timer);window.removeEventListener('pagehide',write)}
 },[...Object.values(data),files])
 return status
}
export default function StudioBar({repository=false,switchView,name,setName,status,children,locked}){
 const [open,show]=useState(false),[query,search]=useState('')
 const ref=useRef()
 const destinations=[['Workspace','Graph'],['Workspace','Functions'],['Workspace','Artifacts'],['Repository','Files'],['Repository','Map'],['Repository','Flow'],['Repository','Artifacts'],['Repository','Execution graph'],['Repository','App requests']]
 const results=destinations.filter(d=>d.join(' ').toLowerCase().includes(query.trim().toLowerCase()))
 function launch(){search('');show(true)}
 useEffect(()=>{
  const key=e=>{
   const root=ref.current?.closest('main')
   if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&root?.getClientRects().length&&!root.querySelector('.traceView,.shade,.chatDock')){
    e.preventDefault();launch()
   }
  }
  document.addEventListener('keydown',key)
  return ()=>document.removeEventListener('keydown',key)
 },[])
 function jump([area,tab]){
  show(false)
  if((area==='Repository')!==repository)switchView()
  requestAnimationFrame(()=>{
   const root=[...document.querySelectorAll('main')].find(el=>el.getClientRects().length)
   const button=[...root?.querySelectorAll(':scope > header .fileBar button,:scope > section > article > nav button')||[]].find(b=>b.innerText.trim().replace(/\s+\d+$/,'')===tab)
   if(button&&!button.disabled){button.click();button.focus()}
  })
 }
 return <div ref={ref} className="projectBar unified">
 <div className="wordmark"><Orbit/>AKKI Studio</div>
 <div className="modeSwitch" role="group" aria-label="Studio view">
 {['Workspace','Repository'].map((mode,i)=><button key={mode} aria-pressed={Boolean(i)===repository} onClick={Boolean(i)===repository?undefined:switchView} title={i?'Browse folders, dependencies and execution':'Build and test Python workflows'}>{mode}</button>)}
 </div>
 <a href="visual.html">Visual projects</a>
 <input aria-label={repository?'Repository name':'Project name'} disabled={locked} value={name} onChange={e=>setName(e.target.value)}/>
 <div className="spacer"/>
 <button title="Quick navigation" aria-keyshortcuts="Control+k Meta+k" onClick={launch}>Jump to… <kbd>Ctrl K</kbd></button>
 {open&&<div className="shade" onMouseDown={e=>{if(e.target===e.currentTarget)show(false)}}><div className="quickJump" role="dialog" aria-label="Quick navigation" onKeyDown={e=>{if(e.key==='Escape')show(false)}}>
 <input autoFocus placeholder="Find a view…" aria-label="Find a view" value={query} onChange={e=>search(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&results.length)jump(results[0])}}/>
 {results.map(d=><button key={d.join('/')} onClick={()=>jump(d)}><small>{d[0]}</small>{d[1]}</button>)}
 {!results.length&&<p>No views match.</p>}<button onClick={()=>show(false)}>Close</button></div></div>}
 <small role="status" title="This tab restores drafts on reload. Save a revision or graph for long-term storage.">{status}</small>
 {children}</div>
}
