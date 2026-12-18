"""Per-account connection to the supervised AKKI worker through JupyterHub."""
import hashlib
import base64
import hmac
from cryptography.fernet import Fernet, InvalidToken
import os
import re
import tempfile
from pathlib import Path
from typing import Literal
from uuid import UUID

import httpx
from fastapi import Depends, HTTPException, Request
from pydantic import BaseModel, Field

ROOT = Path("/data/brain_meaning/.akki-private")
from urllib.parse import urlsplit


def proxy_url(port):
    prefix = os.environ.get("AKKI_JUPYTER_PROXY", "").strip().rstrip("/")
    url = urlsplit(prefix)
    if (url.scheme != "https" or not url.hostname or url.username is not None
            or url.query or url.fragment or not url.path.endswith("/proxy")):
        raise HTTPException(503, "Configure a trusted HTTPS AKKI_JUPYTER_PROXY before pairing.")
    return f"{prefix}/{port}/"

PATCH = "b2dd77074e43739db780a5125fcebf3a0dd14347745efce8c3ae429b240008e2"
API = "/api/protected/gemma/host"


class StudioPrompt(BaseModel):
    goal: str = Field(min_length=1, max_length=24000)


async def studio_model(current, body=None):
    path = key(current)
    if not path.exists():
        raise HTTPException(403, "Pair your GPU server in AKKI first.")
    token = credential(path)
    headers = {
        "Authorization": "token " + token,
        "X-Studio-Key": hmac.new(token.encode(), b"akki-studio-qwen-v1", hashlib.sha256).hexdigest(),
    }
    base = proxy_url(8793)
    try:
        async with httpx.AsyncClient(base_url=base, headers=headers, timeout=230, trust_env=False) as client:
            if body is None:
                result = await client.get("status", timeout=10)
            else:
                result = await client.post("ask", json={"goal": body.goal})
                if result.status_code == 503 and result.content.strip() == b"{}":
                    return {"ready": False}
            result.raise_for_status()
            data = result.json()
            if data.get("model") == "Qwen4-35B-A3B-Fable-5-Q8_0":
                return data
    except (httpx.HTTPError, ValueError):
        pass
    raise HTTPException(502, "Qwen request failed. Check the GPU server and prompt size.")


class Command(BaseModel):
    client: UUID
    op: Literal["chat", "run", "open", "click", "back", "up", "down", "stop", "poll"]
    goal: str = Field("", max_length=24000)
    url: str = Field("", max_length=4096)
    history: list[tuple[str, str]] = Field(default_factory=list, max_length=50)
    x: int = Field(0, ge=0, lt=1280)
    y: int = Field(0, ge=0, lt=850)
    version: int = -1


def cipher():
    secret = os.environ["JWT_SECRET"].encode()
    return Fernet(base64.urlsafe_b64encode(hmac.digest(secret, b"akki-gemma-v1", "sha256")))


def credential(path):
    try:
        return cipher().decrypt(path.read_bytes()).decode()
    except InvalidToken:
        raise HTTPException(409, "Pair Gemma again after key rotation.") from None


def key(user):
    return ROOT / hashlib.sha256(str(user.id).encode()).hexdigest()


async def remote(token, command=None):
    headers = {"Authorization": "token " + token, "X-Akki-Client": "backend-v1"}
    try:
        async with httpx.AsyncClient(headers=headers, timeout=20, trust_env=False) as client:
            r = (await client.get(proxy_url(8770) + "health") if command is None
                 else await client.post(proxy_url(8770) + "control", json=command))
        if r.is_redirect or r.status_code in (401, 403):
            raise HTTPException(403, "JupyterHub denied access. Check the token and server status.")
        if r.status_code == 409:
            raise HTTPException(409, "Gemma is busy in another session.")
        r.raise_for_status()
        data = r.json()
        if not isinstance(data, dict) or data.get("error"):
            raise ValueError()
    except (httpx.HTTPError, ValueError):
        raise HTTPException(503, "Gemma worker unavailable. Check JupyterHub and port 8770.") from None
    if command is None and (data.get("service") != "akki-gemma" or data.get("sha256") != PATCH):
        raise HTTPException(502, "Unexpected Gemma service or weight patch.")
    return data


class BrowserAction(BaseModel):
    client: UUID
    op: Literal["open","observe","back","up","down","click","type","key","press","select","fill","choose"]
    url: str = Field("", max_length=4096)
    text: str = Field("", max_length=3000)
    index: int = Field(0, ge=0, lt=350)
    revision: int = 0
    x: int = Field(0, ge=0, lt=1279)
    y: int = Field(0, ge=0, lt=849)


def install_gemma_host(app, user):
    @app.get(API + "/workspace")
    async def workspace(current=Depends(user)):
        return {"url": proxy_url(8769)}

    @app.post(API + "/browser")
    async def browser(body: BrowserAction, current=Depends(user)):
        if not key(current).exists():
            raise HTTPException(403, "Pair Gemma first.")
        payload = body.model_dump(exclude={"client"})
        payload["session"] = hmac.new(os.environ["JWT_SECRET"].encode(),
            f"browser/{current.id}/{body.client}".encode(), hashlib.sha256).hexdigest()
        try:
            async with httpx.AsyncClient(timeout=25, trust_env=False) as client:
                r = await client.post("http://interactive-browser:8080/action", json=payload)
            if r.status_code == 409:
                raise HTTPException(409, "Browser session expired or full. Open the page again.")
            if r.status_code == 400:
                raise HTTPException(400, "Page changed or action unavailable. Refresh view and retry.")
            r.raise_for_status()
            return r.json()
        except (httpx.HTTPError, ValueError):
            raise HTTPException(503, "Interactive browser unavailable. Check the browser container.") from None

    @app.post(API + "/connect")
    async def connect(request: Request, current=Depends(user)):
        token = (await request.body()).strip()
        if not re.fullmatch(rb"[a-zA-Z0-9_.~-]{20,512}", token):
            raise HTTPException(400, "Invalid token format.")
        health = await remote(token.decode())
        ROOT.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=ROOT, delete=False) as f:
            f.write(cipher().encrypt(token))
        os.replace(f.name, key(current))
        return {"model": health["model"], "patch": health["patch"]}

    @app.get("/api/protected/studio-model")
    async def model_status(current=Depends(user)):
        return await studio_model(current)

    @app.post("/api/protected/studio-model")
    async def model_chat(body: StudioPrompt, current=Depends(user)):
        return await studio_model(current, body)

    @app.get(API + "/status")
    async def status(current=Depends(user)):
        path = key(current)
        if not path.exists():
            return {"configured": False}
        health = await remote(credential(path))
        return {"configured": True, "model": health["model"], "patch": health["patch"]}

    @app.delete(API + "/connect")
    async def disconnect(current=Depends(user)):
        key(current).unlink(missing_ok=True)
        return {"configured": False}

    @app.post(API + "/control")
    async def control(body: Command, current=Depends(user)):
        path = key(current)
        if not path.exists():
            raise HTTPException(409, "Pair Gemma in Browser settings.")
        payload = body.model_dump(exclude={"client"})
        payload["session"] = hashlib.sha256(f"{current.id}/{body.client}".encode()).hexdigest()
        token = credential(path)
        if body.op not in ("poll", "stop"):
            await remote(token)
        return await remote(token, payload)
