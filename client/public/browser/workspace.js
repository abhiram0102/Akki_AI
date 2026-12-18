const $ = id => document.getElementById(id)
let proxy
let peer, ready=false, seq=0, busy=false, page='', timer
const status = text => $('state').textContent=text
function render(d){
  if(d.frame && d.status!=='Chat complete' && d.status!=='Gemma · writing'){
    $('empty').hidden=true
    $('screen').hidden=false
    $('screen').src='data:image/jpeg;base64,'+d.frame
    page=d.url
    $('url').value=page
    $('page').textContent=d.title
  }
  $('pointer').style.display=d.xy?'block':'none'
  if(d.xy){
    $('pointer').style.left=d.xy[0]/12.8+'%'
    $('pointer').style.top=d.xy[1]/8.5+'%'
  }
  if(d.plan!==undefined)$('plan').textContent=d.plan
  if(d.answer!==undefined && d.status!=='Chat complete')$('result').textContent=d.answer
  if(d.log){
    $('history').replaceChildren(...d.log.map(text=>{const item=document.createElement('li');item.textContent=text;return item}))
    $('history').scrollTop=$('history').scrollHeight
  }
}
const api='/api/protected/gemma/host/'
const headers={Authorization:'Bearer '+localStorage.getItem('auth_token'),'Content-Type':'application/json'}
async function host(path,data){
  const res=await fetch(api+path,{headers,...(data?{method:'POST',body:JSON.stringify(data)}:{})})
  const result=await res.json()
  if(!res.ok)throw Error(typeof result.detail==='string'?result.detail:'Gemma connection failed')
  return result
}
const config=await host('status').catch(e=>({error:e.message}))
if(!config.configured && !config.error){
function timeout() {
  busy=false
  $('connect').disabled=false
  $('run').disabled=false
  status('No response · reconnect')
}
function send(op,data={}) {
  if (!ready || peer.closed) return status('Connect Gemma first')
  if(busy && op!=='stop') return
  busy=true
  peer.postMessage({kind:'akki-control',op,...data,seq:++seq},proxy.origin)
  clearTimeout(timer)
  timer=setTimeout(timeout,150000)
}
$('connect').onclick=()=>{
  ready=false
  if(!proxy)return status('Jupyter host not configured')
  peer=window.open(proxy.href,'_blank')
  status(peer?'Waiting for Jupyter…':'Allow the connection tab')
}
window.addEventListener('message',({source,origin,data:d})=>{
  if(!peer || source!==peer || origin!==proxy?.origin || d?.kind!=='akki-state') return
  if(d.ready){ready=true;busy=false;status('Gemma connected');return}
  if(d.seq!==seq)return
  clearTimeout(timer)
  status(d.status)
  busy=!!d.busy
  if (busy) timer=setTimeout(timeout,150000)
  $('run').disabled=busy
  $('connect').disabled=busy
  $('stop').disabled=!busy
  render(d)
})
$('bar').onsubmit=e=>{e.preventDefault();send('open',{url:$('url').value.trim()})}
$('run').onclick=()=>{const goal=$('goal').value.trim();if(goal)send('run',{goal,url:$('url').value.trim()})}
for(const op of ['up','down','back','stop']) $(op).onclick=()=>send(op)
$('screen').onclick=e=>send('click',{x:Math.floor(e.offsetX*1280/e.target.width),y:Math.floor(e.offsetY*850/e.target.height)})
window.addEventListener('pagehide',()=>{if(ready && !peer.closed)send('stop')})
try{
  const res=await fetch('/api/protected/profile',{headers:{Authorization:'Bearer '+localStorage.getItem('auth_token')}})
  if(!res.ok)location.replace('/login')
  else {
    const host=await fetch('/api/protected/gemma/host/workspace',{headers})
    if(host.ok)proxy=new URL((await host.json()).url)
    $('connect').disabled=false
  }
}catch{status('AKKI session unavailable')}

if (window.parent!==window && new URLSearchParams(location.search).has('chat')) {
  const tell=data=>parent.postMessage(data,location.origin)
  const close=document.querySelector('header a')
  close.textContent='← Chat'
  close.onclick=e=>{e.preventDefault();tell({hide:true})}
  let queued=false, chat=null, requestId=null
  let connecting=false,watch
  function disconnect(reason){
    clearInterval(watch)
    clearTimeout(timer)
    connecting=ready=queued=busy=false
    chat=requestId=peer=null
    $('connect').disabled=$('run').disabled=false
    $('stop').disabled=true
    status(reason)
    tell({connectionError:reason})
  }
  window.connecting=()=>connecting
  const connect=$('connect').onclick
  $('connect').onclick=()=>{
    if(connecting||busy)return
    connect()
    if(!peer)return disconnect('Allow the Jupyter connection tab, then click Connect Gemma.')
    connecting=true
    clearInterval(watch)
    const started=Date.now()
    watch=setInterval(()=>{
      if(!peer||peer.closed)disconnect('Jupyter connection closed. Click Connect Gemma.')
      else if(!ready && Date.now()-started>60000)disconnect('Jupyter did not respond. Check sign-in and the AKKI_Browser kernel, then reconnect.')
    },1000)
  }
  window.isLinked=()=>ready && peer && !peer.closed
  window.prepare=()=>{
    if(window.isLinked()||connecting)return
    if($('connect').disabled)throw Error('Waiting for AKKI sign-in. Retry after the page loads.')
    $('connect').click()
    if(!peer)throw Error('Allow the Jupyter connection tab, then click Connect Gemma.')
  }
  window.requestStep=(id,goal,web,url,history)=>{
    if(busy||queued||$('connect').disabled||!peer||peer.closed)return false
    requestId=id
    if(web)return window.akkiTask(goal,url)
    chat={goal,history}
    if(window.isLinked())send('chat',chat)
    else queued=true
    return true
  }
  window.akkiTask=(goal,url)=>{
    if(busy||queued||goal.length>550||$('connect').disabled)return false
    $('goal').value=goal
    $('url').value=url || (/\b(this page|current page|here|this site)\b/i.test(goal)?page:'')
    if(ready && !peer.closed)$('run').click()
    else {queued=true;if(!peer||peer.closed)$('connect').click()}
    return true
  }
  window.addEventListener('message',e=>{
    if(e.source!==peer||e.origin!==proxy?.origin||e.data?.kind!=='akki-state')return
    if(e.data.ready){
      connecting=false
      tell({linked:true})
      if(queued){queued=false;if(chat)send('chat',chat);else $('run').click()}
    }else if(requestId && e.data.seq===seq && !e.data.busy){
      const d=e.data
      tell({complete:true,finishReason:d.finishReason,generatedTokens:d.generatedTokens,modelClass:d.modelClass,id:requestId,status:d.status,answer:d.status===(chat?'Chat complete':'Gemma · finished')?d.answer:'',plan:d.plan,log:d.log,url:d.url})
      chat=null;requestId=null
    }
  })
  $('stop').addEventListener('click',()=>{queued=false})
  window.stopTask=()=>{queued=false;chat=null;requestId=null;send('stop')}
}

}else{
  const client=crypto.randomUUID()
  const embedded=window.parent!==window
  const tell=data=>{if(embedded)parent.postMessage(data,location.origin)}
  if(embedded){
    const close=document.querySelector('header a')
    close.textContent='← Chat'
    close.onclick=e=>{e.preventDefault();tell({hide:true})}
  }
  ready=!!config.configured
  status(ready?'Gemma · '+config.patch:config.error)
  $('connect').disabled=false
  $('connect').textContent='Settings'
  $('connect').onclick=()=>window.open('/browser/setup.html','_blank','noopener')
  window.isLinked=()=>ready
  window.connecting=()=>false
  window.prepare=()=>{if(!ready)throw Error(config.error||'Reload AKKI to reconnect Gemma.')}
  let active
  async function sendDirect(op,data={},id){
    if(busy && op!=='stop')return
    const ticket=++seq
    active=id
    busy=true
    $('run').disabled=true
    $('stop').disabled=op==='stop'
    status('Working…')
    try{
      let state={}, command={client,op,...data}
      const deadline=Date.now()+240000
      for(;;){
        const update=await host('control',command)
        if(ticket!==seq)return
        Object.assign(state,update)
        status(state.status||'Working…')
        render(state)
        if(!state.busy)break
        if(Date.now()>deadline)throw Error('Gemma timed out.')
        command={client,op:'poll',version:state.version??-1}
        await new Promise(resolve=>setTimeout(resolve,650))
        if(ticket!==seq)return
      }
      const {answer,status:label,plan,log,url,finishReason,generatedTokens,modelClass}=state
      const ok=op==='chat'?label==='Chat complete':op==='run'&&label==='Gemma · finished'
      if(id)tell({complete:true,id,status:label,answer:ok?answer:'',plan,log,url,finishReason,generatedTokens,modelClass})
    }catch(e){
      if(ticket===seq){status(e.message);tell({connectionError:e.message})}
    }finally{
      if(ticket===seq){busy=false;active=null;$('run').disabled=false;$('stop').disabled=true}
    }
  }
  window.requestStep=(id,goal,web,url,history)=>{
    if(busy||!ready)return false
    if(web){
      $('goal').value=goal
      $('url').value=url||(/\b(this page|current page|here|this site)\b/i.test(goal)?page:'')
      sendDirect('run',{goal,url:$('url').value},id)
    }else sendDirect('chat',{goal,history},id)
    return true
  }
  window.akkiTask=(goal,url)=>window.requestStep(null,goal,true,url)
  window.stopTask=()=>{if(busy)sendDirect('stop',{},active)}
  $('stop').onclick=window.stopTask
  $('bar').onsubmit=e=>{e.preventDefault();sendDirect('open',{url:$('url').value.trim()})}
  $('run').onclick=()=>window.akkiTask($('goal').value.trim(),$('url').value.trim())
  for(const op of ['up','down','back'])$(op).onclick=()=>sendDirect(op)
  $('screen').onclick=e=>sendDirect('click',{x:Math.floor(e.offsetX*1280/e.target.width),y:Math.floor(e.offsetY*850/e.target.height)})
  if(ready && document.getElementById('interactive')?.tagName){
    const {interactive}=await import('./interactive.js?v=16')
    interactive({$,host,client,render,status,tell,chat:()=>busy,linked:()=>ready})
    for(const id of ['typing','practice','observe'])$(id).hidden=false
    $('interactive').textContent='Isolated Chromium · JavaScript on · Sessions expire after 20 minutes idle'
    $('instructions').textContent='Gemma sees page text and control labels. Use public pages and non-sensitive data. Review external form actions before allowing them. Click the viewport to take over.'
    $('page').textContent='Click the page to use your keyboard'
  }
  if(ready)tell({linked:true})
  else tell({connectionError:config.error})
}
