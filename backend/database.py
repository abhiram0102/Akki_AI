import os
import re
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase

DATABASE_URL = os.environ.get("DATABASE_URL", "")

# Convert URL scheme for asyncpg
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql+asyncpg://", 1)
elif DATABASE_URL.startswith("postgresql://"):
    DATABASE_URL = DATABASE_URL.replace("postgresql://", "postgresql+asyncpg://", 1)

# Check if original URL required SSL
needs_ssl = "sslmode=require" in DATABASE_URL or "sslmode=verify" in DATABASE_URL

# Strip sslmode from URL (asyncpg uses connect_args for ssl)
DATABASE_URL_CLEAN = re.sub(r"[?&]sslmode=\w+", "", DATABASE_URL)
DATABASE_URL_CLEAN = DATABASE_URL_CLEAN.rstrip("?&")

connect_args = {}
if needs_ssl:
    import ssl
    ssl_ctx = ssl.create_default_context()
    ssl_ctx.check_hostname = False
    ssl_ctx.verify_mode = ssl.CERT_NONE
    connect_args["ssl"] = ssl_ctx

engine = create_async_engine(
    DATABASE_URL_CLEAN,
    echo=False,
    connect_args=connect_args,
)
AsyncSessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


async def get_db():
    async with AsyncSessionLocal() as session:
        try:
            yield session
        finally:
            await session.close()


async def init_db():
    # Import all models explicitly so SQLAlchemy registers them before create_all
    from backend.models import (  # noqa: F401
        User, Session, Message, Document, Chunk, Memory,
        ToolRun, Finding, VoiceInteraction, WorkspaceRecord,
        BrainVisitedPage, BrainFrontier, BrainDeadLetter, BrainStats
    )
    async with engine.begin() as conn:
        # Multiple API workers may initialize the schema concurrently.
        if conn.dialect.name == "postgresql":
            await conn.exec_driver_sql("SELECT pg_advisory_xact_lock(82470523)")
        await conn.run_sync(Base.metadata.create_all)
        if conn.dialect.name == "postgresql":
            # Older AKKI databases used last_accessed and omitted metadata.
            columns = set((await conn.exec_driver_sql(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_schema=current_schema() AND table_name='memories'"
            )).scalars())
            if "metadata" not in columns:
                await conn.exec_driver_sql(
                    "ALTER TABLE memories ADD COLUMN metadata JSONB NOT NULL DEFAULT '{}'::jsonb")
            if "last_accessed_at" not in columns:
                await conn.exec_driver_sql(
                    "ALTER TABLE memories ADD COLUMN last_accessed_at TIMESTAMPTZ DEFAULT now()")
                if "last_accessed" in columns:
                    await conn.exec_driver_sql(
                        "UPDATE memories SET last_accessed_at=COALESCE(last_accessed, created_at, now())")
