export function agentStore(key,data){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open('akki-agents',1)
  req.onupgradeneeded=()=>req.result.createObjectStore('projects')
  req.onerror=()=>reject(req.error)
  req.onsuccess=()=>{
   const db=req.result,tx=db.transaction('projects',data?'readwrite':'readonly'),store=tx.objectStore('projects')
   const read=store.get(key)
   let next,conflict=false
   read.onsuccess=()=>{
    next=read.result||{revision:0,versions:[],notes:[],runs:[]}
    if(data){
     if(next.revision!==data.revision){conflict=true;tx.abort();return}
     next={...data,revision:data.revision+1}
     store.put(next,key)
    }
   }
   tx.oncomplete=()=>{db.close();resolve(next)}
   tx.onabort=()=>{db.close();reject(conflict?Error('Changed in another tab. Close and reopen Agents.'):tx.error)}
  }
 })
}
export async function fingerprint(files){
 const enc=new TextEncoder()
 const digest=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(text))),x=>x.toString(16).padStart(2,'0')).join('')
 const parts=[]
 for(const p of Object.keys(files).sort())parts.push([p,await digest(files[p])])
 return digest(JSON.stringify(parts))
}
