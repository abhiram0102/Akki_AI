"""Extracted AKKI API paths for the isolated performance experiment."""
import logging
from types import SimpleNamespace
from typing import Optional
from fastapi import FastAPI, Depends, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded
from sqlalchemy.ext.asyncio import AsyncSession

from backend.database import get_db
from backend.models import User
from backend.auth import get_current_user

logger = logging.getLogger("akki.benchmark")
ai_service = SimpleNamespace()
app = FastAPI()


def _user_rate_key(request: Request) -> str:
    """Use user_id:role as the rate-limit key for authenticated requests;
    fall back to IP for anonymous traffic."""
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Bearer "):
        try:
            from backend.auth import decode_token as _dt
            payload = _dt(auth[7:])
            uid = payload.get("userId", "")
            role = payload.get("role", "analyst")
            if uid:
                return f"user:{role}:{uid}"
        except Exception:
            pass
    return get_remote_address(request)


limiter = Limiter(key_func=_user_rate_key, default_limits=["200/minute"])
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
# Compress all responses ≥ 1 KB — reduces payload by ~70% for JSON
app.add_middleware(GZipMiddleware, minimum_size=1000)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:3000", "http://localhost:5174"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class SecurityHeadersMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                from starlette.datastructures import MutableHeaders
                headers = MutableHeaders(scope=message)
                headers["X-Content-Type-Options"] = "nosniff"
                headers["X-Frame-Options"] = "DENY"
                headers["X-XSS-Protection"] = "1; mode=block"
                headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
                headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()"
                if scope["path"].startswith("/api/"):
                    headers["Cache-Control"] = "no-store"
                headers['Content-Security-Policy'] = (
                    "default-src 'self'; "
                    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://fonts.googleapis.com https://kit.fontawesome.com https://ka-f.fontawesome.com https://replit.com; "
                    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://ka-f.fontawesome.com; "
                    "font-src 'self' https://fonts.gstatic.com https://ka-f.fontawesome.com data:; "
                    "img-src 'self' data: blob: https:; "
                    "connect-src 'self' https://api.elevenlabs.io https://api.tavily.com wss: ws:; "
                    "media-src 'self' blob:;"
                )
                headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains'
            await send(message)

        await self.app(scope, receive, send_with_headers)


app.add_middleware(SecurityHeadersMiddleware)

class ToolExecuteRequest(BaseModel):
    toolName: str
    params: dict
    authorized: bool = False


class StreamChatRequest(BaseModel):
    content: str
    sessionId: Optional[str] = None
    agent: Optional[str] = None
    talk_mode: bool = False   # True → use short friendly Siri-style persona
    history: list[dict] = []  # inline conversation history for talk mode (no DB)


@app.post("/api/tools/execute")
async def run_tool_direct(
    body: ToolExecuteRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    # Allow only local text hashing. No shell, file or network access.
    if body.toolName != "sha256":
        raise HTTPException(status_code=503, detail="This capability is disabled in the Python API.")
    if current_user.role not in {"admin", "analyst"}:
        raise HTTPException(status_code=403, detail="Role cannot execute this tool")
    value = body.params.get("text")
    if not isinstance(value, str) or len(value) > 65536:
        raise HTTPException(status_code=422, detail="Expected text up to 65536 characters")
    from hashlib import sha256
    return {"toolName": "sha256", "digest": sha256(value.encode("utf-8")).hexdigest()}


@app.post("/api/chat/stream")
@limiter.limit("60/minute")
async def stream_chat(
    request: Request,
    body: StreamChatRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Server-Sent Events streaming chat endpoint with a synthetic token source."""
    import json as _json

    # ── Talk mode fast path: skip DB + RAG, use inline history ──────────────
    if body.talk_mode:
        # Release the read transaction before waiting on the upstream stream.
        await db.close()
        # Build messages from inline history + current message
        talk_messages = [
            {"role": m.get("role", "user"), "content": str(m.get("content", ""))}
            for m in (body.history or [])[-6:]
        ] + [{"role": "user", "content": body.content}]

        async def talk_event_generator():
            import json as _json
            try:
                TALK_SYSTEM = """You are AKKI — a warm, witty, highly intelligent AI companion.
You talk exactly like a brilliant best friend: casual, natural, fun, direct.

STRICT RULES:
- Keep replies SHORT (1-3 sentences max for simple questions, 4-5 for complex ones)
- NEVER use bullet points, headers, or markdown formatting
- NEVER write lists or numbered steps unless explicitly asked
- Sound human — use contractions (you're, I'd, that's, let's)
- Be warm and engaging, occasionally use light humour
- If asked something technical, give the key insight concisely — not a lecture
- Match the user's energy: if they're casual, be casual; if serious, be precise
- End with a natural follow-up question or comment to keep conversation alive

Examples:
User: hey what is machine learning
AKKI: It's basically teaching computers to learn from examples instead of hard-coding rules — like how you recognized cats by seeing thousands of them. Want me to go deeper?

User: i'm bored
AKKI: Oof, the worst! Want to explore something cool? I can geek out about AI, cybersecurity, coding — just say the word."""

                async for chunk in ai_service.stream_completion(
                    talk_messages,
                    agent="planner",
                    system_prompt=TALK_SYSTEM,
                    temperature=0.85,
                ):
                    yield f"data: {_json.dumps({'type': 'token', 'text': chunk})}\n\n"

                yield f"data: {_json.dumps({'type': 'done'})}\n\n"
            except Exception as e:
                logger.error("[Talk] stream error: %s", e)
                yield f"data: {_json.dumps({'type': 'error', 'message': str(e)})}\n\n"

        return StreamingResponse(
            talk_event_generator(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "X-Accel-Buffering": "no",
                "Connection": "keep-alive",
            },
        )

    raise HTTPException(422, "Only talk mode is included in the benchmark")
