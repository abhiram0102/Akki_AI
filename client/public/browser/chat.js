(() => {
  const original=window.fetch.bind(window)
  const tasks=AkkiTasks()
  let frame,panel,toggle,provider,pending,enabled=true,session=null,version=0
  const composer=()=>document.querySelector('textarea[data-testid="textarea-message"],textarea[placeholder^="Ask anything"]')
  const bridge=()=>frame?.contentWindow
  function label(){
    if(!toggle)return
    const text=tasks.active?'Gemma · Stop':!enabled?'Use Gemma':bridge()?.isLinked?.()?'Jupyter linked':bridge()?.connecting?.()?'Waiting for Jupyter…':'Connect Gemma'
    if(toggle.textContent!==text)toggle.textContent=text
    provider.hidden=!enabled||tasks.active
    toggle.disabled=!!(enabled&&!tasks.active&&(bridge()?.isLinked?.()||bridge()?.connecting?.()))
  }
  function stop(){
    tasks.stop()
    if(pending){bridge()?.stopTask?.();pending.fail('Stopped.')}
    label()
  }
  function reset(){version++;stop();tasks.reset();session=null}
  function explainFailure(box){
    const errors=document.querySelectorAll?.('p,div,span')
    if(!errors)return
    for(const item of errors){
      if(item.childElementCount || item.dataset.gemmaNotice ||
        !/^gemini_?api_?key is not configured\.?$/i.test(item.textContent.trim()))continue
      item.dataset.gemmaNotice='true'
      const note=document.createElement('div')
      note.style.cssText='margin-top:8px;font:13px/1.5 system-ui;color:#95f5ff'
      note.textContent='This reply came from Gemini. Select Gemma below and resend your message. '
      const retry=document.createElement('button')
      retry.type='button'
      retry.textContent='Connect Gemma'
      retry.style.cssText='text-decoration:underline'
      retry.onclick=()=>{
        if(tasks.active)return
        if(!enabled||!bridge()?.isLinked?.())toggle.click()
        box.focus()
      }
      note.append(retry)
      item.after(note)
    }
  }
  function mount(){
    if(location.pathname==='/login' && panel){
      reset();panel.remove();panel=frame=toggle=null;enabled=true
    }
    const box=composer()
    tasks.tray.hidden=!box && !tasks.active
    if(!box)return
    if(!panel){
      panel=document.createElement('div')
      panel.style.cssText='position:fixed;inset:0;z-index:99999;background:#070d17'
      panel.hidden=true
      frame=document.createElement('iframe')
      frame.title='AKKI shared browser'
      frame.src='/browser/index.html?chat=1&v=16'
      frame.style.cssText='width:100%;height:100%;border:0'
      panel.append(frame)
      document.body.append(panel)
    }
    if(!toggle?.isConnected){
      toggle=document.createElement('button')
      toggle.type='button'
      toggle.title='Connect to Jupyter for Gemma chat. Open Browser settings for direct access.'
      toggle.style.cssText='background:#092331;color:#95f5ff;padding:5px 9px;border:1px solid #287189;border-radius:9px;font:12px monospace'
      provider=document.createElement('button')
      provider.type='button'
      provider.textContent='Use default AI'
      provider.style.cssText='margin-left:10px;font:12px monospace;color:#9eb2c9'
      provider.onclick=()=>{if(!tasks.active){enabled=false;label()}}
      toggle.onclick=()=>{
        if(tasks.active)return stop()
        enabled=true
        try{
          if(!bridge()?.prepare)throw Error('Gemma is loading. Try again in a moment.')
          bridge().prepare()
        }catch(e){tasks.show(e.message);tasks.tray.open=true}
        label()
      }
      box.parentElement.prepend(toggle,provider)
    }
    explainFailure(box)
    label()
  }
  new MutationObserver(mount).observe(document.body,{childList:true,subtree:true})
  mount()
  window.addEventListener('click',e=>{
    if(e.target.closest('[data-akki-browser]')&&frame){e.preventDefault();panel.hidden=false}
    if(/^\+?\s*new chat/i.test(e.target.closest('button')?.textContent?.trim()||''))reset()
  },true)
  window.addEventListener('akki-session-reset',reset)
  window.addEventListener('message',e=>{
    if(!frame||e.source!==bridge()||e.origin!==location.origin)return
    const d=e.data
    if(d?.hide)panel.hidden=true
    if(d?.connectionError){
      tasks.show(d.connectionError);tasks.tray.open=true
      pending?.fail(d.connectionError)
    }
    if(d?.linked||d?.connectionError||d?.disconnected)label()
    if(!pending||!d?.complete||d.id!==pending.id)return
    if(!d.answer)return pending.fail(d.status||'Gemma returned no answer.')
    panel.hidden=true
    pending.success({...d,text:d.answer})
  })
  function call(goal,web,url,history){
    return new Promise((resolve,reject)=>{
      const id=crypto.randomUUID()
      function end(fn,value){if(id!==pending?.id)return;clearTimeout(timer);pending=null;fn(value)}
      const timer=setTimeout(()=>{bridge()?.stopTask?.();pending?.fail('Timeout. Reconnect Jupyter from Browser.')},web?600000:150000)
      pending={id,success:x=>end(resolve,x),fail:x=>end(reject,Error(x))}
      if(web)panel.hidden=false
      if(!bridge()?.requestStep?.(id,goal,web,url,history))pending.fail('Browser busy or disconnected. Check Browser → Connect Gemma.')
    })
  }
  window.fetch=async(input,init)=>{
    if(!enabled||init?.method!=='POST'||!['/api/chat/stream','/api/protected/chat/message'].includes(input))return original(input,init)
    const body=JSON.parse(init.body)
    if(!body.content||body.talk_mode||!['/','/coding','/tutor'].includes(location.pathname))return original(input,init)
    if(!panel)mount()
    if(body.sessionId!==session){reset();session=body.sessionId||null}
    const current=version
    let content,plan,ok=false
    try{
      const task=tasks.execute(body,call,()=>{
        if(!bridge()?.prepare)throw Error('Browser is loading. Retry in a moment.')
        bridge().prepare()
      })
      label()
      const result=await task
      if(current!==version)throw Error('Conversation changed.')
      content=result.answer;session=result.sid;plan=result.plan;ok=true
    }catch(err){content=err.message;tasks.show(content)}
    finally{label()}
    if(current!==version)return new Response(null,{status:409})
    const meta={agent:'planner',agentName:ok?'Gemma':'AKKI',agentRole:ok?'Jupyter':'Connection status'}
    if(input==='/api/chat/stream'){
      const events=[{type:'agent',...meta},{type:'token',text:content},{type:'done',sessionId:session}]
      return new Response(events.map(v=>'data: '+JSON.stringify(v)+'\n\n').join(''),{headers:{'Content-Type':'text/event-stream'}})
    }
    const msg=content=>({id:crypto.randomUUID(),createdAt:new Date().toISOString(),content})
    return Response.json({sessionId:session,agentPlan:plan,userMessage:msg(body.content),assistantMessage:{...msg(content),...meta}})
  }
})()
