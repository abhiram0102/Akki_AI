import {build} from 'esbuild'
import assert from 'node:assert/strict'
import {once} from 'node:events'
const {outputFiles}=await build({entryPoints:['../client/src/lib/api.js'],bundle:true,platform:'node',write:false,format:'esm'})
const {api}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
globalThis.location=new URL('http://localhost/')
api.baseUrl=location.origin
const events=new BroadcastChannel('akki-studio-requests-v1')
await import('../client/public/studio/requests.js')
localStorage.setItem('studio.traceUntil',String(Date.now()+30000))
const captured=once(events,'message',{signal:AbortSignal.timeout(6000)})
const result=await api.get('/api/health?check=private-example')
const [event]=await captured
assert.equal(result.status,'ok')
assert.equal(event.data.handler,'backend.main.health')
assert.equal(event.data.route,'/api/health')
assert.equal(event.data.status,200)
assert.ok(!JSON.stringify(event.data).includes('private-example'))
console.log(event.data)
events.close()
