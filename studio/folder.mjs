import {sourceEntry,validate} from './repository.mjs'

const generated=/^(node_modules|\.git|\.venv|venv|__pycache__|\.next|\.pytest_cache|\.worktrees|\.mypy_cache|\.tox|\.cache|coverage|dist|build)$/i
export const generatedPath=path=>path.split('/').slice(1,-1).some(part=>generated.test(part))

async function* children(dir){
 if(dir.values){yield* dir.values();return}
 const reader=dir.createReader()
 while(true){
  const batch=await new Promise((resolve,reject)=>reader.readEntries(resolve,reject))
  if(!batch.length)return
  yield* batch
 }
}

export async function collectFolder(root,progress=()=>{},{includeGenerated=false,sourceOnly=false,signal,skipped=new Set()}={}){
 if(!root||!(root.kind==='directory'||root.isDirectory))throw Error('Choose one folder.')
 const files=[],batch=[]
 let bytes=0,last=0
 const isSource=f=>sourceEntry(f.webkitRelativePath.slice(root.name.length+1))
 const tooLarge=()=>files.length>30000||bytes>134217728
 async function flush(){
  const results=await Promise.all(batch.splice(0).map(async({entry,full})=>{
   try{
    const file=entry.getFile?await entry.getFile():await new Promise((resolve,reject)=>entry.file(resolve,reject))
    return {name:file.name,size:file.size,webkitRelativePath:full,arrayBuffer:()=>file.arrayBuffer()}
   }catch(err){throw Error('Cannot access '+full+'. '+err.message)}
  }))
  signal?.throwIfAborted()
  for(const f of results){
   if(sourceOnly&&!isSource(f))continue
   bytes+=f.size
   files.push(f)
   if(tooLarge()&&!sourceOnly){
    sourceOnly=true
    skipped.add('non-source files (import limit)')
    const sources=files.filter(isSource)
    files.length=0
    bytes=0
    for(const item of sources){files.push(item);bytes+=item.size}
   }
   if(tooLarge())throw Error('Source files exceed 30,000 files or 128 MiB. Choose a smaller folder.')
  }
  if(Date.now()-last>100){
   progress(files.length,files.slice(-12).map(f=>f.webkitRelativePath))
   last=Date.now()
   await new Promise(resolve=>setTimeout(resolve,0))
  }
 }
 async function walk(dir,path){
  for await(const entry of children(dir)){
   signal?.throwIfAborted()
   const full=path+'/'+entry.name
   if(entry.kind==='directory'||entry.isDirectory){
    if((sourceOnly||!includeGenerated)&&generated.test(entry.name)){skipped.add(entry.name);continue}
    await walk(entry,full)
    continue
   }
   const relative=full.slice(root.name.length+1)
   if(sourceOnly&&!sourceEntry(relative))continue
   validate(relative)
   batch.push({entry,full})
   if(batch.length===24)await flush()
  }
 }
 await walk(root,root.name)
 if(batch.length)await flush()
 if(!files.length)throw Error(root.name+' contains no matching files. Check the folder filters.')
 progress(files.length,files.slice(-12).map(f=>f.webkitRelativePath))
 return files
}
