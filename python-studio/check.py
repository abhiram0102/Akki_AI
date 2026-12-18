"""Run inside the AKKI backend with the example modules as JSON on stdin."""
import asyncio, json, sys, uuid, re
from backend.services.python_studio import Request,diagram
from backend.services import gemma_host as host
import httpx

async def check(files):
    g=diagram(Request(files=files,mode='insert',source='normalize',target='classify',name='inspect_ticket'))
    assert 'inspect_ticket' in g['nodes']
    assert diagram(Request(files=g['files']))['links']==g['links']
    print('Python graph round trip passed',flush=True)
    async def run(f,mode):
        async with httpx.AsyncClient(timeout=35) as c:
            r=(await c.post('http://python-studio:8080/run',json=dict(mode=mode,files=f,input={'text':'API incident'}))).json()
            print(mode,r['ok'],r['log'][-400:],flush=True)
            assert r['ok']
            return r['log']
    await run(g['files'],'test')
    paths=[p for p in host.ROOT.iterdir() if re.fullmatch('[0-9a-f]{64}',p.name)]
    assert len(paths)==1,'Requires one AKKI pairing'
    async def send(payload=None):
        return await host.remote(host.credential(paths[0]),payload)
    print('Verified patch',(await send())['patch'],flush=True)
    goal='Return only the complete updated Python file agents.py without commentary or Markdown. Preserve all unrelated code.\nTask: Edit classify only. Urgent when text contains outage or incident. Otherwise normal. Use two explicit substring membership tests joined by or. Preserve all other functions.\nProject instructions: \nSource:\n'+files['agents.py']
    for k in ['workflow.py','main.py','test_workflow.py']:
        if len(goal)+len(files[k])+len(k)<4450:
            goal+='\nReference only '+k+'\n'+files[k]
    sid=uuid.uuid4().hex*2
    d=await send(dict(session=sid,op='chat',goal=goal,history=[]))
    for _ in range(120):
        if not d.get('busy'):break
        await asyncio.sleep(1)
        d.update(await send(dict(session=sid,op='poll',version=d.get('version',-1))))
    assert d.get('status')=='Chat complete' and d.get('finishReason')!='length',d.get('status')
    a=d['answer']
    m=re.search(r'\x60{3}(?:python|py)?\s*([\s\S]*?)\x60{3}',a)
    files['agents.py']=(m[1] if m else a).strip()+'\n'
    files['test_workflow.py']+='\n\ndef test_incident():\n    assert run({"text":"API incident"})["priority"]=="urgent"\n'
    diagram(Request(files=files))
    await run(files,'test')
    assert 'Page on-call | api incident' in await run(files,'run')
    print('Gemma end-to-end backend PASS')

asyncio.run(check(json.load(sys.stdin)))
