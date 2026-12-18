"""Ephemeral browser sessions. No Jupyter credentials or host mounts."""
import asyncio, base64, ipaddress, re, socket, time
from pathlib import Path
from urllib.parse import urlsplit, quote_plus
from aiohttp import web
from playwright.async_api import async_playwright, Error

DEMO = "https://practice.akki.invalid/"
sessions = {}
locks = {}


async def relay(reader, writer):
    while chunk := await reader.read(65536):
        writer.write(chunk)
        await writer.drain()


async def tunnel(reader, writer):
    # Resolve once and connect to that public IPv4 address, never to a re-resolved name.
    peer = None
    tasks = []
    try:
        raw = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 8)
        method, dest, _ = raw.split(b"\r\n")[0].decode("ascii").split()
        name, port = dest.rsplit(":", 1)
        if method != "CONNECT" or port != "443" or not re.fullmatch(r"[A-Za-z0-9.-]+", name):
            return
        infos = await asyncio.get_running_loop().getaddrinfo(name, 443, family=socket.AF_INET, type=socket.SOCK_STREAM)
        addr = ipaddress.ip_address(infos[0][4][0])
        if not addr.is_global or addr.is_multicast:
            return
        upstream, peer = await asyncio.wait_for(asyncio.open_connection(str(addr), 443), 10)
        writer.write(b"HTTP/1.1 200 Connection Established\r\n\r\n")
        tasks = [asyncio.create_task(relay(reader, peer)), asyncio.create_task(relay(upstream, writer))]
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    except (OSError, ValueError, asyncio.IncompleteReadError, asyncio.LimitOverrunError):
        pass
    finally:
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        writer.close()
        if peer:
            peer.close()


SCAN = """() => {
 const visible = el => {const r=el.getBoundingClientRect();return r.width && r.height && getComputedStyle(el).visibility==='visible'}
 const elements=[...document.querySelectorAll('input,textarea,select,button,a[href],[role=button],[role=option],[role=tab],[contenteditable=true]')].filter(e=>visible(e)&&!e.disabled)
 const targets=elements.map((e,i)=>{
  const label=(e.labels?.[0]?.innerText||e.ariaLabel||e.placeholder||e.innerText||e.title||e.name||e.type||'').trim().slice(0,75)
  const kind=e.tagName==='INPUT'?e.type:e.tagName.toLowerCase()
  const secret=/password|cc-|one-time-code|credit card|passcode|secret|api key|security code/i.test([kind,label,e.autocomplete,e.name].join(' '))
  const choices=kind==='select'?[...e.options].slice(0,14).map(o=>o.text).join('|'):''
  return {i,kind,label,secret,choices,filled:!!(e.matches('textarea,input:not([type=checkbox]):not([type=radio])')&&e.value),checked:!!e.checked,
   selected:kind==='select'?e.selectedOptions[0]?.text:'',href:e.tagName==='A'?e.href:''}
 })
 return {elements,targets,text:document.body.innerText.slice(0,3400)}
}"""


async def route(req):
    if req.request.url == DEMO:
        return await req.fulfill(path="practice.html", content_type="text/html")
    if urlsplit(req.request.url).scheme != 'https':
        return await req.abort()
    await req.continue_()


async def snapshot(s):
    p = s['page']
    await p.wait_for_timeout(180)
    new = await p.evaluate_handle(SCAN)
    old = s.get('scan')
    if old:
        try:
            await old.dispose()
        except Error:
            pass
    s['scan'] = new
    s['revision'] += 1
    meta = await new.evaluate("r=>({items:r.targets.slice(0,350),text:r.text})")
    frame = await p.screenshot(type='jpeg', quality=68, timeout=5000)
    return dict(**meta, frame=base64.b64encode(frame).decode(), url=p.url, title=await p.title(),
                revision=s['revision'], xy=s.get('xy'))


async def perform(s, d):
    p, op = s['page'], d['op']
    if op == 'open':
        url = d.get('url','').strip()
        if not url.startswith('https://'):
            url = 'https://duckduckgo.com/?q='+quote_plus(url)
        target = urlsplit(url)
        if not target.hostname or target.username or target.port not in (443,None):
            raise ValueError()
        await p.goto(url, wait_until='domcontentloaded',timeout=15000)
    elif op == 'back':
        await p.go_back(wait_until='domcontentloaded')
    elif op in ('up','down'):
        await p.mouse.wheel(0, 600 if op=='down' else -600)
    elif op == 'click':
        s['xy'] = [d['x'],d['y']]
        await p.mouse.click(*s['xy'])
    elif op == 'type':
        await p.keyboard.insert_text(d['text'])
    elif op == 'key':
        await p.keyboard.press(d['text'])
    elif op in ('press','fill','select','choose'):
        scan, i = s['scan'], d['index']
        if d['revision'] != s['revision'] or not 0 <= i < 350:
            raise ValueError()
        info = await scan.evaluate('(r,i)=>r.targets[i]', i)
        el = (await scan.evaluate_handle('(r,i)=>r.elements[i]', i)).as_element()
        if not el or info['secret'] or info['kind'] in ('file','password') or not await el.is_visible():
            raise ValueError()
        if op=='fill' and info['kind'] not in ('text','textarea','email','search','url','number','tel','date','time','div'):
            raise ValueError()
        if op=='press' and (info['kind']!='a' or not info['href'].startswith('https://') or await el.get_attribute('href') is None or await el.evaluate('e=>e.href')!=info['href']):
            raise ValueError()
        await el.scroll_into_view_if_needed()
        await el.hover()
        box=await el.bounding_box()
        s['xy']=[int(box['x']+box['width']/2), int(box['y']+box['height']/2)]
        if op=='select':
            await el.select_option(label=d['text'])
        else:
            await el.click()
            if op=='fill':
                if not await el.evaluate('e=>e===document.activeElement'):
                    raise ValueError()
                await p.keyboard.press('Control+a')
                await p.keyboard.insert_text(d['text'])
    elif op!='observe':
        raise ValueError()
    result = await snapshot(s)
    if d.get('reader'):
        text = await p.locator('body').inner_text()
        start = max(0, int(d.get('offset', 0)))
        term = d.get('find', '').strip()
        match = text.lower().find(term.lower(), start) if term else -1
        if match >= 0:
            start = max(0, match - 250)
        result.update(text=text[start:start+5000], offset=start,
                      length=len(text), match=match)
    return result


async def handle(request):
    d=await request.json()
    sid=d['session']
    if not re.fullmatch('[a-f0-9]{64}',sid):
        raise web.HTTPForbidden()
    async with locks.setdefault(sid, asyncio.Lock()):
        if sid not in sessions:
            if d['op']!='open' or len(sessions)>=6:
                raise web.HTTPConflict()
            ctx=await browser.new_context(viewport={'width':1280,'height':850}, accept_downloads=False,service_workers='block')
            await ctx.route('**/*',route)
            page=await ctx.new_page()
            ctx.on('page',lambda popup:asyncio.create_task(popup.close()))
            page.set_default_timeout(5500)
            sessions[sid]=dict(page=page,revision=0)
        s=sessions[sid]
        s['last']=time.monotonic()
        try:
            return web.json_response(await perform(s,d))
        except (ValueError,KeyError,TypeError,Error,AttributeError):
            raise web.HTTPBadRequest(text='Page changed or action unavailable. Refresh view and retry.')


async def main():
    global browser
    server=await asyncio.start_server(tunnel,'127.0.0.1',8081)
    async with async_playwright() as pw:
        browser=await pw.chromium.launch(proxy={'server':'http://127.0.0.1:8081','bypass':'<-loopback>'},
            args=['--disable-quic','--force-webrtc-ip-handling-policy=disable_non_proxied_udp'])
        app=web.Application(client_max_size=32768)
        app.router.add_post('/action',handle)
        runner=web.AppRunner(app,access_log=None)
        await runner.setup()
        await web.TCPSite(runner,'0.0.0.0',8080).start()
        while browser.is_connected():
            await asyncio.sleep(30)
            for sid,s in list(sessions.items()):
                if time.monotonic()-s['last']>1200 and not locks[sid].locked():
                    await sessions.pop(sid)['page'].context.close()
            for sid in list(locks):
                if sid not in sessions and not locks[sid].locked():
                    locks.pop(sid,None)

asyncio.run(main())
