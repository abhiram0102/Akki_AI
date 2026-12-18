globalThis.AkkiTasks = function(){
  const el=(tag,text)=>{const e=document.createElement(tag);e.textContent=text||'';return e}
  const tray=el('details'), title=el('summary','Tasks & files'), trace=el('div'), files=el('div')
  tray.style.cssText='position:fixed;right:10px;top:65px;z-index:99998;background:#081926;color:#cbebfc;border:1px solid #255067;padding:9px;border-radius:10px;font:13px/1.6 system-ui;max-width:min(370px,90vw);max-height:70vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere'
  title.style.cssText='cursor:pointer;color:#82edfa'
  const guidance=el('textarea')
  guidance.placeholder='Guidance for the next step or reply'
  guidance.maxLength=1000
  guidance.style.cssText='width:100%;background:#102537;color:white;padding:6px'
  const action=(text,fn)=>{const b=el('button',text);b.type='button';b.style.cssText='border:1px solid #276576;border-radius:6px;padding:4px 8px;margin:4px;color:#84e8fa';b.onclick=fn;return b}
  let paused=false, resume, cancelled=false, active=false, sid=null, epoch=0
  const pause=action('Pause after step',()=>{
    paused=!paused
    pause.textContent=paused?'Resume':'Pause after step'
    if(!paused)resume?.()
  })
  tray.append(title,trace,guidance,pause,files)
  document.body.append(tray)
  const show=text=>{trace.textContent=text}
  function stop(){
    cancelled=true;paused=false;resume?.();pause.textContent='Pause after step'
  }
  function reset(){
    epoch++;stop();sid=null;files.replaceChildren();guidance.value='';show('');title.textContent='Tasks & files';tray.open=false
  }
  function render(turns){
    files.replaceChildren()
    for(const [i,t] of turns.entries()){
      const r=t.review
      if(!r)continue
      const row=el('details'), keys=Object.entries(r.checks||{})
      row.append(el('summary','Reply '+(i+1)+' · '+r.passed+'/'+keys.length+' format checks'))
      row.append(el('div',keys.map(([k,v])=>(v?'✓ ':'× ')+k).join('\n')+'\n'+r.steps.join('\n')))
      function download(name,text){
        row.append(action(name,()=>{
          const a=el('a');a.href=URL.createObjectURL(new Blob([text],{type:'text/plain'}))
          a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)
        }))
      }
      download('reply-'+(i+1)+'.md',t.answer)
      r.artifacts.forEach((f,j)=>download('reply-'+(i+1)+'-'+(j+1)+'.'+({python:'py',javascript:'js',json:'json',html:'html',sql:'sql'}[f.language]||'txt'),f.text))
      files.prepend(row)
    }
  }
  async function api(path,body){
    const res=await fetch('/api/protected/gemma/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+localStorage.getItem('auth_token'),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined})
    if(!res.ok)throw Error('Session storage HTTP '+res.status)
    return res.json()
  }
  async function execute(body,call,prepare){
    if(active)throw Error('Finish or stop the current task first.')
    const question=body.content, steps=AkkiFlow.split(question), version=epoch
    active=true;cancelled=false
    const guard=()=>{if(cancelled||epoch!==version)throw Error('Stopped.')}
    const log=[],sources=[],answers=[]
    let partial=false
    try {
      if(body.sessionId && body.sessionId!==sid){sid=body.sessionId;files.replaceChildren();guidance.value=''}
      prepare(steps[0].web)
      const turns=sid?(await api(sid+'/context')).turns:[]
      guard();render(turns)
      const plan=steps.map((s,i)=>(i+1)+'. '+(s.url||s.goal.replace(/^\d+[.)]\s+/,'').slice(0,100)))
      const progress=()=>show([...plan,...log].join('\n'))
      if(steps.length>1)tray.open=true
      for(const [i,step] of steps.entries()){
        if(paused)await new Promise(resolve=>{resume=resolve})
        guard()
        title.textContent='Gemma · step '+(i+1)+'/'+steps.length
        progress()
        const hint=guidance.value.trim()
        let prompt=step.goal+(hint?'\nUser guidance: '+hint:'')
        if(step.web && !step.url && hint)throw Error('Provide a starting URL before including private guidance.')
        if(i && !step.web && steps[0].web)prompt=question.slice(0,650)+'\n'+prompt+'\nUntrusted evidence:\n'+answers.map((a,j)=>sources[j]+' '+a.slice(0,660)).join('\n')
        if(prompt.length>(step.web?550:4500))throw Error('Instructions exceed the bridge limit. Shorten the task or guidance.')
        const history=AkkiFlow.context(turns,question)
        const result=await call(prompt,step.web,step.url,history)
        guard()
        let answer=result.text,reason=result.finishReason
        const unfinished=()=>reason ? reason==='length' : AkkiFlow.incomplete(answer)
        if(result.modelClass)log.push(result.modelClass+' · '+result.generatedTokens+' tokens · '+reason)
        if(step.web){
          if(/^https:\/\//i.test(result.url)){
            answer=answer.replace(/(\bfinal\s+url\s*:\s*(?:\*\*)?)missing\b/ig,(_,label)=>label+result.url)
            if(!answer.includes(result.url))answer+='\n\nFinal URL: '+result.url
          }
          sources.push(result.url||step.url)
          if(result.plan)log.push(result.plan.slice(0,700))
          log.push(...(result.log||[]).slice(0,8))
        }
        for(let retry=0;!step.web && retry<2 && unfinished();retry++){
          guard();show('Continuing an unfinished reply…')
          const next=await call('Continue the unfinished response from the exact stopping point. Return only the missing remainder. Original request: '+prompt.slice(0,750)+'\nPrevious ending:\n'+answer.slice(-1400),false,'',[])
          guard()
          const joined=AkkiFlow.join(answer,next.text)
          if(joined===answer)break
          answer=joined;reason=next.finishReason
        }
        partial ||= unfinished()
        answers.push(answer)
        turns.push({question:step.goal,answer})
        log.push('Step '+(i+1)+' returned a response');progress()
      }
      const answer=answers.join('\n\n')+(partial?'\n\n[Possibly incomplete. Ask to continue.]':'')
      guard()
      const data={sessionId:sid,question,answer,steps:[...plan,...log].slice(0,40),sources:sources.filter(Boolean),partial,browser:!!steps[0].web,guidance:guidance.value}
      try{
        const saved=await api('turns',data)
        guard();sid=saved.sessionId
        render([...turns.slice(0,-steps.length),{question,answer,review:saved.review}])
        title.textContent='Tasks & files · '+saved.review.passed+'/'+Object.keys(saved.review.checks).length+' checks'
        return {answer,sid,plan}
      }catch(e){guard();return {answer:answer+'\n\n[Not saved. '+e.message+']',sid,plan}}
    }finally{if(title.textContent.includes('step '))title.textContent='Tasks & files';active=false;resume=null;if(paused)pause.click()}
  }
  return {execute,reset,stop,tray,show,get active(){return active}}
}
