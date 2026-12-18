import asyncio, uuid, re
from tune import recall
from backend.services import gemma_host as host

async def check():
    paths=[p for p in host.ROOT.iterdir() if re.fullmatch('[0-9a-f]{64}',p.name)]
    assert len(paths)==1
    async def send(payload=None):
        return await host.remote(host.credential(paths[0]),payload)
    print('patch',(await send())['patch'],flush=True)
    for n in [32,96,160]:
        row=recall(700,n)
        sid=uuid.uuid4().hex*2
        goal=row['prompt']
        d=await send(dict(session=sid,op='chat',goal=goal,history=[]))
        for _ in range(90):
            if not d.get('busy'):break
            await asyncio.sleep(1)
            d.update(await send(dict(session=sid,op='poll',version=d.get('version',-1))))
        print(n,len(goal),d.get('status'),d.get('answer','').strip()==row['answer'],flush=True)
        if d.get('busy'):break

asyncio.run(check())
