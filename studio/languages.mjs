import {languages} from '@codemirror/language-data'
import {LanguageDescription} from '@codemirror/language'
import {parser as java} from '@lezer/java'
import {parser as cpp} from '@lezer/cpp'
import {parser as rust} from '@lezer/rust'
import {parser as go} from '@lezer/go'
import {parser as php} from '@lezer/php'

export const suffix=p=>p.split('/').pop().split('.').pop().toLowerCase()
const parsers={java,cpp,c:cpp,h:cpp,hpp:cpp,cc:cpp,cxx:cpp,rs:rust,go,php}
const labels={js:'JavaScript',cjs:'JavaScript',mjs:'JavaScript',ts:'TypeScript',mts:'TypeScript',cts:'TypeScript',jsx:'JSX',tsx:'TSX',py:'Python',rb:'Ruby',pl:'Perl',sh:'Shell',bash:'Shell',cs:'C#',rs:'Rust',go:'Go',java:'Java',php:'PHP',sql:'SQL',lua:'Lua',c:'C',cpp:'C++'}
const runtime={js:'Node.js',mjs:'Node.js',cjs:'Node.js',ts:'Node.js · type stripping',mts:'Node.js · type stripping',cts:'Node.js · type stripping',py:'Python',java:'Java 21',rb:'Ruby',php:'PHP',sh:'Shell',bash:'Bash',pl:'Perl',sql:'SQLite · in memory',lua:'Lua'}
export const languageOptions=languages
export function detect(path,override){
 const ext=suffix(path)
 const name=override||labels[ext]
 const desc=name==='Plain text'?null:(name&&LanguageDescription.matchLanguageName(languages,name,false))||LanguageDescription.matchFilename(languages,path.split('/').pop())
 return {name:name||desc?.name||'Plain text',desc,runner:runtime[ext],parser:parsers[ext],structured:!!parsers[ext]||/\.(py|[cm]?[jt]sx?)$/i.test(path)}
}
export function outline(parser,text,root,add){
 const walk=(node,parent)=>{
  let next=parent
  if(node.type.isError)root.warning='Partial syntax tree · check syntax or dialect'
  const id=node.getChild('Definition')||node.getChild('BoundIdentifier')||node.getChild('DefName')||node.getChild('Name')||node.getChild('FunctionDeclarator')?.getChild('Identifier')
  if(id&&/^(FunctionDefinition|FunctionDecl|MethodDecl|FunctionItem|MethodDeclaration|ClassDeclaration|ConstructorDeclaration)$/.test(node.name)){
   const end=node.getChild('Block')?.from||node.getChild('CompoundStatement')?.from||node.to
   next=add(parent,node.name==='ClassDeclaration'?'class':'function',text.slice(id.from,id.to),node.from,node.to,{signature:text.slice(node.from,Math.min(end,node.from+160))})
  }else if(/^(CallExpression|CallExpr|MethodInvocation)$/.test(node.name)){
   const name=text.slice(node.from,Math.min(node.to,node.from+140)).split('(')[0].trim()
   next=add(parent,'call',name,node.from,node.to)
  }else if(node.name==='ReturnStatement')next=add(parent,'return',text.slice(node.from,Math.min(node.to,node.from+100)),node.from,node.to)
  for(let c=node.firstChild;c;c=c.nextSibling)walk(c,next)
 }
 walk(parser.parse(text).topNode,root)
}
