"""Isolated benchmark only. No production tokens, data, or model requests."""
import asyncio
import json
import os

if os.environ["DATABASE_URL"] != "postgresql://postgres@akki-perf-db/postgres":
    raise RuntimeError("Only the ephemeral benchmark DB is allowed")

from backend.main import app, ai_service
from backend.auth import create_access_token, hash_password
from backend.database import AsyncSessionLocal, engine
from backend.models import User, RevokedToken


async def synthetic_stream(*args, **kwargs):
    for word in ("hello", " world", "!"):
        await asyncio.sleep(0.05)
        yield word


ai_service.stream_completion = synthetic_stream


async def seed():
    async with engine.begin() as conn:
        for model in (User, RevokedToken):
            await conn.run_sync(model.__table__.create)
    password = hash_password("synthetic")
    async with AsyncSessionLocal() as db:
        users = [User(username=f"perf{i}", email=f"{i}@example.invalid",
                      password=password, role="analyst") for i in range(200)]
        db.add_all(users)
        await db.commit()
        with open("/tmp/tokens.json", "w") as out:
            json.dump([create_access_token(u.id, u.role) for u in users], out)
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(seed())
