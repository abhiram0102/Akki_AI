import {build} from 'esbuild'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
const contents=readFileSync('python.jsx','utf8').replace(/import .*css'/g,'').split('createRoot(document')[0]+
"\nimport {renderToString} from 'react-dom/server';export const markup=renderToString(<App/>);export {layout}"
const {outputFiles}=await build({stdin:{contents,resolveDir:process.cwd(),loader:'jsx'},platform:'node',packages:'external',bundle:true,write:false,format:'cjs',loader:{'.py':'text','.txt':'text','.css':'empty'}})
const m={exports:{}}
new Function('require','module','exports',outputFiles[0].text)(createRequire(import.meta.url),m,m.exports)
assert.match(m.exports.markup,/Incident triage/)
const data=m.exports.layout({nodes:{START:{},END:{},hello:{fn:'hello'}},links:[{source:'START',target:'hello'},{source:'hello',target:'END'}]},'hello',['hello'])
assert.equal(data.edges.length,2)
assert.ok(data.nodes.find(n=>n.id==='hello').className.includes('passed'))
console.log('Editor render and trace layout passed')
