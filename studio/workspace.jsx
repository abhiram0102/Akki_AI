import React,{useState} from 'react'
import {unzipSync} from 'fflate'

export const empty={
 'workflow.py':`from langgraph.graph import StateGraph, START, END

builder = StateGraph(dict)
builder.add_edge(START, END)
graph = builder.compile()
`,
 'agents.py':'',
 'main.py':`import json
import sys
from workflow import graph


def run(data):
    state = data
    for step in graph.stream(data, stream_mode="updates"):
        for node, change in step.items():
            print(json.dumps({"node": node, "change": change}, default=str))
            if change is not None:
                state = change
    return state


if __name__ == "__main__":
    print(json.dumps({"result": run(json.load(sys.stdin))}, default=str))
`
}
export const isCode=f=>f.endsWith('.py')
export const keyOf=v=>v.file+':'+v.fn
const valid=/^[a-zA-Z_]\w{0,60}\.(py|json|txt|csv|md|yaml|yml|xml|tsv|sql|toml|jsonl)$/
export async function imports(list){
 const data={}
 function put(name,bytes){
  if(!valid.test(name)||name in data)throw Error('Unsupported or duplicate filename: '+name)
  data[name]=new TextDecoder('utf-8',{fatal:true}).decode(bytes).replaceAll('\r\n','\n')
 }
 for(const f of list){
  if(f.size>2000000)throw Error('Use files below 2 MB')
  const bytes=new Uint8Array(await f.arrayBuffer())
  if(f.name.endsWith('.zip')){
   let size=0,count=0
   const entries=unzipSync(bytes,{filter:e=>{
    if(e.name.endsWith('/')||['requirements.txt','_studio/input.json','_studio/last-run.txt'].includes(e.name))return false
    if(!valid.test(e.name)||++count>48||(size+=e.originalSize)>600000)throw Error('Use a flat ZIP of up to 48 supported files')
    return true
   }})
   for(const [n,b] of Object.entries(entries))put(n,b)
  }else put(f.name,bytes)
 }
 if(!Object.keys(data).length)throw Error('No project files found')
 return data
}

export function Library({tab,functions,files,focus,visit,add,linked,bind,remove,upload,disabled}){
 const [filter,search]=useState('')
 const matches=s=>s.toLowerCase().includes(filter.toLowerCase())
 const assets=Object.keys(files).filter(k=>!isCode(k))
 return <div className="library">
 <nav><input type="search" aria-label="Search project" placeholder="Find by name or module" value={filter} onChange={e=>search(e.target.value)}/>
 <button disabled={disabled} onClick={add}>{tab==='Functions'?'+ Function':'+ Artifact'}</button>
 <button disabled={disabled} onClick={upload}>Import</button></nav>
 {tab==='Functions'?<>
 {!functions.length&&<p>Create a function or import Python modules to begin.</p>}
 {functions.filter(v=>matches(keyOf(v))).map(v=><button className={'entry '+(focus===keyOf(v)?'tab':'')} key={keyOf(v)+v.line} onClick={()=>visit(v)}>
 <code>{v.fn}({v.args})</code><small>{v.file} · L{v.line}</small></button>)}
 </>:<>
 <p>{focus?'Link files to '+focus+'. All project files are readable by Python.':'Select a function to link its artifacts. Python can read files by name.'}</p>
 {!assets.length&&<p>Import a dataset or create a text, JSON, CSV or prompt file.</p>}
 {assets.filter(matches).map(k=><nav key={k}>
 <button onClick={()=>visit({file:k})}>{k}</button><span>{files[k].length} chars</span>
 {focus&&<button disabled={disabled} onClick={()=>bind(k)}>{linked.includes(k)?'Unlink':'Link'}</button>}
 <button disabled={disabled} onClick={()=>remove(k)}>Remove</button></nav>)}
 </>}
 </div>
}

export function Dialog({mode,close,submit,files,file,graph,edge}){
 const [value,set]=useState(''),[error,warn]=useState('')
 const [module,select]=useState(file==='workflow.py'&&'agents.py' in files?'agents.py':isCode(file)?file:Object.keys(files).find(isCode))
 const [body,write]=useState('return state')
 const [args,params]=useState('state')
 const fn=mode==='New function', route=mode==='Reroute'
 return <div className="shade"><form role="dialog" aria-label={mode} onKeyDown={e=>{if(e.key==='Escape')close()}} onSubmit={e=>{
 e.preventDefault()
 try{
 if(['New module','New artifact'].includes(mode)&&(!valid.test(value)||value in files||isCode(value)!==(mode==='New module')))throw Error('Choose an unused filename with the correct extension.')
 if(fn&&(!/^[a-zA-Z_]\w*$/.test(value)||graph.functions?.some(v=>v.file===module&&v.fn===value)))throw Error('Choose a unique Python identifier.')
 submit(value,module,'\n\ndef '+value+'('+args+'):\n'+body.split('\n').map(l=>'    '+l).join('\n')+'\n')
 }catch(e){warn(e.message)}
 }}>
 <b>{mode}</b>
 {route?<select required value={value} onChange={e=>set(e.target.value)}><option value="">Destination for {edge.label}</option>{Object.keys(graph.nodes).filter(k=>k!=='START').map(k=><option key={k}>{k}</option>)}</select>:
 <input required autoFocus aria-label="Name" placeholder={mode==='New artifact'?'rules.json':mode==='New module'?'tools.py':mode==='New project'?'Project name':'Function name'} value={value} onChange={e=>set(e.target.value)}/>}
 {fn&&<><select aria-label="Module" value={module} onChange={e=>select(e.target.value)}>{Object.keys(files).filter(isCode).map(k=><option key={k}>{k}</option>)}</select>
 <label>Parameters <input aria-label="Parameters" value={args} onChange={e=>params(e.target.value)}/></label>
 <textarea required aria-label="Function body" value={body} onChange={e=>write(e.target.value)}/></>}
 {mode==='New artifact'&&<small>UTF-8 · json, jsonl, txt, csv, tsv, md, yaml, yml, xml, sql, toml</small>}
 {mode==='New project'&&<small>Starts a fresh draft. Save any changes to this project first.</small>}
 {error&&<p>{error}</p>}
 <footer><button type="button" onClick={close}>Cancel</button><button className="primary">{route?'Redirect':'Create'}</button></footer>
 </form></div>
}

export function FunctionEditor({symbol,files,close,apply,attached}){
 const {file,line,end,fn}=symbol
 const lines=files[file].split('\n')
 const [source,write]=useState(lines.slice(line-1,end).join('\n'))
 const [error,warn]=useState(''),[busy,wait]=useState(false),[deleting,remove]=useState(false)
 const canDelete=!attached && symbol.top && !lines[line-2]?.trim().startsWith('@')
 async function update(e){
  e.preventDefault()
  wait(true)
  try{
   const replacement=deleting?[]:source.split('\n')
   const updated=[...lines.slice(0,line-1),...replacement,...lines.slice(end)].join('\n')
   await apply({...files,[file]:updated},deleting)
  }catch(err){warn(err.message);wait(false)}
 }
 return <div className="shade"><form className="functionEditor" role="dialog" aria-label="Edit function" onSubmit={update}>
 <b>{fn} · {file} · L{line}–{end}</b>
 {deleting?<p>This removes the definition from this draft. Check references and tests before saving.</p>:
 <><textarea autoFocus required spellCheck={false} aria-label="Function source" value={source} onChange={e=>write(e.target.value)}/>
 <small>Edit the signature or implementation. Update imports and callers in the project editor when renaming a function.</small></>}
 {error&&<p>{error}</p>}
 <footer>
 {canDelete&&<button type="button" disabled={busy} onClick={()=>remove(!deleting)}>{deleting?'Back':'Remove function'}</button>}
 <button type="button" disabled={busy} onClick={close}>Cancel</button>
 <button className="primary" disabled={busy}>{deleting?'Confirm removal':'Apply changes'}</button>
 </footer>
 </form></div>
}
