// Shared with the offline regression suite. Keep the legacy notebook's input limits.
globalThis.AkkiFlow = (() => {
  function split(question) {
    const urls = [...new Set((question.match(/https:\/\/[^\s<>"']+/ig)||[]).map(u=>u.replace(/[.,;)]+$/,'')))]
    const web = urls.length > 0 || /^(?:\/browse\b|(?:please )?(?:open (?:the )?browser|visit|navigate to|go to|browse|search (?:the )?(?:web|internet|online|for)|look up|research online|use (?:the )?browser)\b)/i.test(question)
    if (urls.length > 4) throw Error('Use at most four starting pages per task.')
    if (web) {
      const goal=question.replace(/https:\/\/[^\s<>"']+/ig,'').replace(/^\/browse\s*/i,'').trim()
      if(goal.length>500)throw Error('Shorten the browser instructions to 500 characters.')
      const tasks=(urls.length?urls:['']).map(url=>({url,web:true,goal:goal||'Summarize the main page and cite it.'}))
      if(tasks.length>1)tasks.push({goal:'Compare the findings using the evidence above and cite the corresponding URLs.'})
      return tasks
    }
    if(question.length>4500)throw Error('Split this input into smaller messages. The current Jupyter bridge accepts 4500 characters.')
    const items=question.split(/\n(?=\s*\d+[.)]\s)/).filter(Boolean)
    if((items.length>=3 || (items.length===2 && /^\s*1[.)]\s/.test(items[0]) && /^\s*2[.)]\s/.test(items[1]))) && items.length<=7 && !question.includes('~~~') && !question.includes(String.fromCharCode(96).repeat(3))){
      const lead=/^\s*\d+[.)]/.test(items[0])?'':items.shift()
      return items.map(item=>({goal:(lead+'\n'+item).trim()}))
    }
    return [{goal:question}]
  }
  function context(turns,q) {
    const words=s=>new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)||[])
    const wanted=words(q)
    const ranked=turns.filter(t=>!t.review?.partial).map((t,i)=>{
      const match=[...words(t.question+' '+t.answer)].filter(x=>wanted.has(x)).length
      return {t,i,score:match*3+i/Math.max(1,turns.length)+(i>=turns.length-2?50:0)}
    }).sort((a,b)=>b.score-a.score).slice(0,4).sort((a,b)=>a.i-b.i)
    return ranked.map(({t})=>[t.question.slice(0,400),t.answer.length>650?t.answer.slice(0,320)+' … '+t.answer.slice(-320):t.answer])
  }
  function incomplete(s){
    return (s.match(/^\s*\x60{3}/gm)||[]).length%2===1 ||
      (s.length>220 && !/[.!?。！？…\x60)\]}'"*]$/.test(s.trim()))
  }
  function join(a,b){
    for(let n=Math.min(a.length,b.length,400);n>=12;n--)
      if(a.endsWith(b.slice(0,n)))return a+b.slice(n)
    return a+(a.endsWith('\n')||b.startsWith('\n')?'':'\n')+b
  }
  return {split,context,incomplete,join}
})()
