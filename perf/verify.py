"""Run inside the disposable API container after load testing."""
import asyncio
import os
import uuid

import httpx

assert os.environ["DATABASE_URL"] == "postgresql://postgres@akki-perf-db/postgres"
with open("/tmp/fixture-key") as secret:
    os.environ["JWT_SECRET"] = secret.read().strip()
from backend.auth import create_access_token, revoke_token
from backend.database import AsyncSessionLocal, engine
from backend.models import User


async def verify():
    async with AsyncSessionLocal() as db:
        users = [User(username=uuid.uuid4().hex, email=f"{uuid.uuid4()}@example.invalid",
                      password="disabled", role=role) for role in ("analyst", "viewer")]
        db.add_all(users)
        await db.commit()
        # A role claim alone must not grant access.
        analyst, viewer = [create_access_token(u.id, "admin") for u in users]
    async with httpx.AsyncClient(base_url="http://127.0.0.1:5000") as client:
        async def check(token, status, name="sha256"):
            r = await client.post("/api/tools/execute", headers={"Authorization": f"Bearer {token}"},
                                  json={"toolName": name, "params": {"text": "abc"}})
            assert r.status_code == status, (r.status_code, status)
            assert r.headers["x-frame-options"] == "DENY"
            assert r.headers["cache-control"] == "no-store"

        await check("invalid", 401)
        await check(viewer, 403)
        await check(analyst, 200)
        await check(analyst, 503, "unknown")
        await revoke_token(analyst, 600)
        await check(analyst, 401)
    await engine.dispose()
    print("Auth, revocation, role, disabled-tool and response header checks passed")


asyncio.run(verify())
