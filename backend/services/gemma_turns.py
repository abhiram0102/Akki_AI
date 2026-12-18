"""Save paired, user-owned turns from the Jupyter client. No model credentials."""
import re
from datetime import datetime, timezone, timedelta
from uuid import UUID, uuid4
from fastapi import Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from backend.models import Message, Session


class Turn(BaseModel):
    sessionId: UUID | None = None
    question: str = Field(min_length=1, max_length=20000)
    answer: str = Field(min_length=1, max_length=80000)
    steps: list[str] = Field(default_factory=list, max_length=40)
    sources: list[str] = Field(default_factory=list, max_length=30)
    guidance: str = Field(default="", max_length=1000)
    partial: bool = False
    browser: bool = False


def review(turn):
    blocks = re.findall(r"(?ms)^[ \t]*" + chr(96)*3 + r"([^\n]*)\n(.*?)^[ \t]*" + chr(96)*3 + r"[ \t]*$", turn.answer)
    files = [{"language": lang.strip()[:40], "text": text} for lang, text in blocks[:20]]
    checks = {"Complete ending": not turn.partial,
              "Balanced code fences": len(re.findall(r"(?m)^\s*" + chr(96)*3, turn.answer)) % 2 == 0}
    if turn.browser:
        checks["Visited URL cited"] = any(url.startswith("https://") and url in turn.answer for url in turn.sources)
    if re.search(r"\b(code block|python script|javascript function)\b", turn.question, re.I):
        checks["Code included"] = any(f["text"].strip() for f in files)
    if any(len(v) > 2000 for v in turn.steps + turn.sources):
        raise HTTPException(422, "Trace item too long")
    return {"agentName": "Gemma", "origin": "jupyter-client", "steps": turn.steps,
            "guidance": turn.guidance, "sources": turn.sources, "artifacts": files,
            "checks": checks, "passed": sum(checks.values()), "partial": turn.partial}


def install_gemma_turns(app, get_db, user, owner):
    @app.post("/api/protected/gemma/turns")
    async def save_turn(body: Turn, db=Depends(get_db), current=Depends(user)):
        sid = str(body.sessionId or uuid4())
        meta = review(body)
        if body.sessionId:
            await owner(db, sid, current.id)
        else:
            db.add(Session(id=sid, owner_id=current.id, title=body.question[:80],
                           mode="chat", context={"workspace": "chat", "provider": "gemma"}))
            await db.flush()
        now = datetime.now(timezone.utc)
        for index, (role, content) in enumerate([("user", body.question), ("assistant", body.answer)]):
            db.add(Message(session_id=sid, role=role, content=content, tool_calls=[],
                           created_at=now + timedelta(microseconds=index),
                           metadata_=meta if index else {"origin": "jupyter-client"}))
        await db.commit()
        return {"sessionId": sid, "review": meta}

    @app.get("/api/protected/gemma/{session_id}/context")
    async def context(session_id: UUID, db=Depends(get_db), current=Depends(user)):
        sid = str(session_id)
        await owner(db, sid, current.id)
        rows = (await db.execute(select(Message).where(
            Message.session_id == sid, Message.role.in_(["user", "assistant"])
        ).order_by(Message.created_at.desc()).limit(80))).scalars().all()
        pairs, question = [], None
        for row in reversed(rows):
            if row.role == "user":
                question = row.content
            elif question and (row.metadata_ or {}).get("origin") == "jupyter-client":
                pairs.append({"question": question, "answer": row.content, "review": row.metadata_})
                question = None
        return {"turns": pairs}
