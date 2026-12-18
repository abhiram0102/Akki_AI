import {build} from 'esbuild'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const dir='../client/public/studio/'
await build({entryPoints:['python.jsx'],bundle:true,minify:true,loader:{'.py':'text','.txt':'text'},outfile:dir+'python.js'})
const asset=ext=>'python.'+ext+'?v='+createHash('sha256').update(readFileSync(dir+'python.'+ext)).digest('hex').slice(0,12)
writeFileSync(dir+'index.html','<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AKKI Studio · Code</title><script>if(location.hash.length>5)location.replace("visual.html"+location.hash)</script><link rel="stylesheet" href="'+asset('css')+'"><div id="root"></div><script src="'+asset('js')+'"></script></html>')
