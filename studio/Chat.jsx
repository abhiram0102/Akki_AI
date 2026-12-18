import AgentLab from './AgentLab.jsx'
import {startGuide} from './LiveGuide.jsx'
import React,{useState,useEffect,useRef} from 'react'
import {MessageCircle,ArrowUp,Square,X,Plus,Code2,Copy,Check,MessagesSquare} from 'lucide-react'
import {gemma,modelStatus} from './api.mjs'
import './design.css'
import {guide,rankGuide,buildPrompt,chatPrefix,readChats} from './guide.mjs'

function Answer({text}){
 const [copied,set]=useState(false)
 return <div className="answer">{text.split('```').map((part,i)=>i%2?<pre key={i}>{part.replace(/^\w*\n/,'')}</pre>:<div key={i}>{part.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((s,k)=>s.startsWith('**')?<strong key={k}>{s.slice(2,-2)}</strong>:s.startsWith('`')?<code key={k}>{s.slice(1,-1)}</code>:s)}</div>)}
 <button onClick={async()=>{try{await navigator.clipboard.writeText(text);set(true);setTimeout(()=>set(false),1800)}catch{set(false)}}}>{copied?<Check/>:<Copy/>}{copied?'Copied':'Copy'}</button></div>
}

export default function Chat({agent,path,source,meta='',model,view,project}){
 const [open,toggle]=useState(false),[messages,log]=useState([]),[input,type]=useState(''),[busy,wait]=useState(false),[error,fail]=useState(''),[attach,include]=useState(true),[status,report]=useState('')
 const [live,enable]=useState(true)
 const [panel,show]=useState('chat'),[rows,list]=useState([]),[warning,warn]=useState('')
 const [id,identify]=useState(()=>crypto.randomUUID()),[remove,confirm]=useState('')
 const prefix=chatPrefix()
 function load(){
  try{list(readChats(prefix,localStorage))}catch{warn('History unavailable in this browser.')}
 }
 function switchChat(row){
  identify(row?.id||crypto.randomUUID());log(row?.messages||[]);type('');fail('');show('chat');confirm('')
  requestAnimationFrame(()=>box.current?.focus())
 }
 function erase(key){
  try{
   localStorage.removeItem(prefix+key)
   if(key===id)switchChat()
   confirm('');load()
  }catch{warn('Could not delete chat.')}
 }
 const [search,query]=useState(''),[area,filter]=useState('')
 const [hint,tell]=useState('')
 function targets(){
  const root=launcher.current?.closest('.traceView, main')
  const found=new Map()
  if(!root)return found
  const allowed=new Set([...guide.map(g=>g[2]),'Run','Run function','Run selected','Test repository','Use result as test','Insert step','Reroute','Disconnect','Detach node','Edit','AI edit','Trace calls','Open ZIP / files','Upload','Alternate picker','Saved graphs','Revision history','+ Path','+ Function','+ Module','+ Step','Arrange','Parallel','Sequential','Neighbors','Log','Source','Follow','Play','Edit source','Choose entry','Find function','Add function','Save graph','Open source ↗','Execution graph','Export ZIP','Execution root','Map','Project context','Repository','History'])
  for(const el of root.querySelectorAll('button, a, input, select, textarea')){
   if(el.closest('.chatDock')||el.disabled||!el.getClientRects().length)continue
   const name=(el.getAttribute('aria-label')||el.getAttribute('title')||el.innerText||'').trim().replace(/\s*\(?\d+\)?$/,'').trim()
   if(name&&allowed.has(name)&&!found.has(name))found.set(name,el)
  }
  return found
 }
 function highlight(label){
  const target=targets().get(label)
  if(!target){tell('That control is no longer visible. Check the steps below.');return}
  toggle(false)
  requestAnimationFrame(()=>{
   target.scrollIntoView({block:'center',inline:'center'})
   target.focus({preventScroll:true})
   target.classList.add('guideSpot')
   setTimeout(()=>target.classList.remove('guideSpot'),4500)
  })
 }
 const launcher=useRef()
 const available=panel==='guide'&&open?targets():new Map()
 const topics=rankGuide(view,search).filter(row=>(!area||row[0]===area)&&search.toLowerCase().trim().split(/\s+/).every(word=>row.join(' ').toLowerCase().includes(word)))
 const abort=useRef(),end=useRef(),box=useRef()
 const context=attach&&typeof source==='string'&&source.length?('Selection: '+path+'\n'+meta.slice(0,480)+'\n'+source.slice(0,1850)):''
 useEffect(()=>{if(open&&!model){const check=()=>modelStatus().then(report).catch(e=>report(e.message));check();const timer=setInterval(check,30000);return()=>clearInterval(timer)}},[open,model])
 useEffect(()=>()=>abort.current?.abort(),[])
 useEffect(()=>{if(open)end.current?.scrollIntoView({block:'nearest'})},[messages,busy,open,error,panel])
 function close(){toggle(false);launcher.current?.focus()}
 async function send(q,force=false){
  const question=q.trim()
  if(!question||busy)return
  const goal=buildPrompt(view,question,messages,context,(model||status).startsWith('Qwen'),[...targets().keys()])
  const controller=new AbortController()
  abort.current=controller
  type('');fail('');wait(true)
  const topic=guide.find(([,label])=>question.startsWith('Walk me through “'+label+'”'))
  const entry={steps:topic?.[3],role:'You',text:question,path:context?path:''}
  log(old=>[...old,entry])
  function record(text){
   const next=[...messages,entry,{role:'Assistant',text}]
   log(next)
   if(prefix&&prefix===chatPrefix())try{
    localStorage.setItem(prefix+id,JSON.stringify({id,project,view,time:Date.now(),messages:next}))
    warn('')
   }catch{warn('Chat could not be saved. Check browser storage.')}

  }
  if(force||live&&/^(?:how (?:do|can|should|to|would)|where (?:can|do|is)|guide me|show me|walk me|help me|take me|i want to|can you (?:show|guide|walk))/i.test(question)){
   wait(false);toggle(false);log(messages)
   startGuide(question,messages.slice(-2).map(m=>m.text.slice(0,220)).join(' '),record)
   return
  }
  try{
   const text=await gemma(goal,controller.signal)
   if(!text?.trim())throw Error('The model returned an empty reply.')
   record(text)
  }catch(e){
   log(old=>old.filter(m=>m!==entry));type(question)
   fail(controller.signal.aborted?'Stopped. Your question is ready to edit.':e.message)
  }finally{wait(false);requestAnimationFrame(()=>box.current?.focus())}
 }
 return <><button className="askAI" data-guide-view={view} ref={launcher} aria-expanded={open} onClick={()=>toggle(!open)}><MessageCircle/>Ask AI</button>
 {open&&<aside className="chatDock" data-panel={panel} role="dialog" aria-label="Ask AI" onKeyDown={e=>{if(e.key==='Escape')close()}}>
 <div className="chatTop"><MessagesSquare/><strong>Ask AI</strong><button title="New chat" aria-label="New chat" disabled={busy} onClick={()=>{switchChat()}}><Plus/></button><button aria-label="Close chat" onClick={close}><X/></button></div>
 <div className="provider">{model||status||'Checking model…'}</div>
 <div className="chatNav">
 {['Chat',...(agent?['Build']:[]),'Guide','History'].map(k=><button disabled={busy} key={k} aria-pressed={panel===k.toLowerCase()} onClick={()=>{show(k.toLowerCase());confirm('');if(k==='History')load()}}>{k}</button>)}
 </div>
 {panel==='build'&&agent?<AgentLab key={agent.instance} {...agent} question={input} close={()=>show('chat')}/>:<>
 {warning&&<small role="alert">{warning}</small>}
 {panel==='history'?<div className="chatFeed historyList">
 <p>{prefix?'Saved in this browser. Replies may include code.':'Sign in to save chats in this browser.'}</p>
 {!rows.length&&<p>No saved chats yet.</p>}
 {rows.map(r=><div key={r.id}><button disabled={busy} onClick={()=>switchChat(r)}>{r.messages[0].text.slice(0,85)}<small>{r.project} · {r.view} · {new Date(r.time).toLocaleString()}</small></button>
 <button disabled={busy} onClick={()=>remove===r.id?erase(r.id):confirm(r.id)}>{remove===r.id?'Confirm delete':'Delete'}</button></div>)}
 </div>:panel==='guide'?<div className="chatFeed studioGuide">
 <strong>{view}</strong>
 <input type="search" aria-label="Search guide" placeholder="Search features, buttons or tasks" value={search} onChange={e=>query(e.target.value)}/>
 <select aria-label="Guide section" value={area} onChange={e=>filter(e.target.value)}><option value="">All areas</option>{[...new Set(guide.map(g=>g[0]))].map(a=><option key={a}>{a}</option>)}</select>
 <p>{topics.length} of {guide.length} topics · Show me highlights a control without activating it.</p>
 {hint&&<p role="status">{hint}</p>}
 {!topics.length&&<button onClick={()=>{filter('');query('')}}>Clear filters</button>}
 {topics.map(([group,label,target,help])=><details key={label} open={topics.length===1||undefined}>
 <summary>{label}<small>{group}</small></summary><p>{help}</p>
 <div>{available.has(target)&&<button onClick={()=>highlight(target)}>Show me · {target}</button>}
 <button disabled={busy} onClick={()=>{show('chat');type('Walk me through “'+label+'” in '+group+' from my current screen. What must I select first?');requestAnimationFrame(()=>box.current?.focus())}}>Ask for a walkthrough</button></div></details>)}
 </div>:<>
 <div className="chatFeed" role="log">
 {!messages.length&&<div className="welcome"><div className="chatMark"><Code2/></div><h2>How can I help?</h2><p>You’re in {view}. Ask for a walkthrough or help with your code. {prefix?'Chats are saved in this browser.':'Sign in to save chats.'}</p>
 {['How do I use this screen?','What features might I be missing here?','How do I trace a request from frontend to backend?','Explain the selected code step by step'].map(q=><button key={q} disabled={busy} onClick={()=>send(q)}>{q}</button>)}</div>}
 {messages.map((m,i)=><div key={i} className={'turn '+m.role}><small>{m.role}{m.path?' · '+m.path:''}</small>{m.role==='You'?<>{m.text}{m.steps&&<div className="studioSteps"><strong>Studio guide</strong><br/>{m.steps}</div>}</>:<Answer text={m.text}/>}</div>)}
 {busy&&<p role="status">Generating answer…</p>}
 {error&&<p role="alert">{error}</p>}<div ref={end}/></div>
 <div className="compose">
 {typeof source==='string'&&source.length>0?<><label><input type="checkbox" checked={attach} onChange={e=>include(e.target.checked)}/>{path}</label>
 {context&&<details><summary>Preview excerpt · {Math.min(source.length,1850)} of {source.length} characters</summary><pre>{context}</pre></details>}</>:<small>No source attached</small>}
 <label title="Share visible control labels with the model as you navigate"><input type="checkbox" checked={live} onChange={e=>enable(e.target.checked)}/>Live guidance for how-to questions</label>
 <textarea ref={box} autoFocus aria-label="Chat question" value={input} disabled={busy} maxLength={1500} placeholder="Ask a question…" onChange={e=>type(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send(input)}}}/>
 <div>Enter to send · Shift + Enter for a new line{!busy&&<button disabled={!input.trim()} onClick={()=>send(input,true)}>Guide me</button>}{busy?<button onClick={()=>abort.current.abort()}><Square/>Stop</button>:<button className="primary" disabled={!input.trim()} onClick={()=>send(input)}><ArrowUp/>Send</button>}</div>
 </div></>}</>}</aside>}</>
}
