import os
import secrets
from hashlib import sha256
from sqlalchemy import delete
from backend.models import RevokedToken
from backend.database import AsyncSessionLocal
import bcrypt
from datetime import datetime, timedelta, timezone
from jose import JWTError, jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from backend.database import get_db
from backend.models import User

_raw_secret = os.environ.get("JWT_SECRET", "")
if not _raw_secret:
    raise RuntimeError(
        "JWT_SECRET environment variable is not set. "
        "Set a strong random secret (≥32 chars) before starting the server."
    )
JWT_SECRET: str = _raw_secret

ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_DAYS = 7

security = HTTPBearer()


def hash_password(password: str) -> str:
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), hashed_password.encode("utf-8"))
    except Exception:
        return False


def create_access_token(user_id: str, role: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(days=ACCESS_TOKEN_EXPIRE_DAYS)
    payload = {"jti": secrets.token_hex(16), "userId": user_id, "role": role, "exp": expire}
    return jwt.encode(payload, JWT_SECRET, algorithm=ALGORITHM)


def decode_token(token: str) -> dict:
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[ALGORITHM])
        return payload
    except JWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token",
        )


async def revoke_token(token: str, expires_in_seconds: int) -> None:
    now = datetime.now(timezone.utc)
    async with AsyncSessionLocal() as db:
        await db.execute(delete(RevokedToken).where(RevokedToken.expires_at <= now))
        await db.merge(RevokedToken(
            digest=sha256(token.encode()).hexdigest(),
            expires_at=now + timedelta(seconds=expires_in_seconds),
        ))
        await db.commit()


async def verified_payload(token: str, db: AsyncSession) -> dict:
    payload = decode_token(token)
    if await db.get(RevokedToken, sha256(token.encode()).hexdigest()):
        raise HTTPException(status_code=401, detail="Token revoked")
    return payload


async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: AsyncSession = Depends(get_db),
) -> User:
    payload = decode_token(credentials.credentials)
    user_id = payload.get("userId")
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid token payload")

    # Check revocation and identity in the same database snapshot.
    digest = sha256(credentials.credentials.encode()).hexdigest()
    revoked = select(RevokedToken.digest).where(RevokedToken.digest == digest).exists()
    result = await db.execute(select(User).where(User.id == user_id, ~revoked))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    return user
