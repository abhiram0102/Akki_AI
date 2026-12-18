import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync} from 'node:fs'
const dir='../client/public/studio/'
const path=dir+'visual.html'
writeFileSync(path,readFileSync(path,'utf8').replace(/app\.(css|js)\?v=[\w-]+/g,(_,ext)=>{
 const file='app.'+ext
 return file+'?v='+createHash('sha256').update(readFileSync(dir+file)).digest('hex').slice(0,12)
}))
