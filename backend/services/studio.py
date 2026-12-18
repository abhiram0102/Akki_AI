"""Owner-scoped, immutable project snapshots with optimistic concurrency."""
import json
from uuid import UUID
from fastapi import Depends, HTTPException
from sqlalchemy import func, select, Integer, UniqueConstraint
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, mapped_column
from sqlalchemy.dialects.postgresql import JSONB, UUID as PGUUID
from backend.models import Base, OwnedRecord


class StudioRevision(OwnedRecord, Base):
    __tablename__ = "studio_revisions"
    __table_args__ = (UniqueConstraint("user_id", "project", "version"),)
    project: Mapped[str] = mapped_column(PGUUID(as_uuid=False))
    version: Mapped[int] = mapped_column(Integer)
    document: Mapped[dict] = mapped_column(JSONB)


def install_studio(app, get_db, user):
    base = "/api/protected/studio"
    R = StudioRevision

    @app.get(base)
    async def projects(python: bool=False, db=Depends(get_db), current=Depends(user)):
        q = select(R.project, R.version, R.created_at, R.document["name"].astext.label("name")).where(
            R.user_id == current.id, func.coalesce(R.document["runtime"].astext,"visual")==("python" if python else "visual")).distinct(R.project).order_by(R.project, R.version.desc())
        return (await db.execute(q)).mappings().all()

    @app.get(base + "/{pid}/history")
    async def history(pid: UUID, db=Depends(get_db), current=Depends(user)):
        q = select(R.version, R.created_at, R.document["name"].astext.label("name")).where(
            R.user_id == current.id, R.project == str(pid)).order_by(R.version.desc())
        return (await db.execute(q)).mappings().all()

    @app.get(base + "/{pid}")
    async def load(pid: UUID, version: int | None = None, db=Depends(get_db), current=Depends(user)):
        q = select(R).where(R.project == str(pid), R.user_id == current.id)
        if version is not None:
            q = q.where(R.version == version)
        row = (await db.execute(q.order_by(R.version.desc()).limit(1))).scalar_one_or_none()
        if not row:
            raise HTTPException(404, "No such project revision")
        return {"version": row.version, "document": row.document}

    @app.put(base + "/{pid}")
    async def save(pid: UUID, document: dict, version: int, db=Depends(get_db), current=Depends(user)):
        if len(json.dumps(document)) > 2000000:
            raise HTTPException(413, "Project exceeds 2 MB. Export large artifacts before saving.")
        if not isinstance(document.get("name"), str) or not isinstance(document.get("nodes"), list):
            raise HTTPException(422, "Invalid project")
        latest = (await db.execute(select(R.version).where(R.project == str(pid),
            R.user_id == current.id).order_by(R.version.desc()).limit(1))).scalar_one_or_none() or 0
        conflict = HTTPException(409, "Newer version saved elsewhere. Export a copy or reload the project.")
        if latest != version:
            raise conflict
        db.add(R(project=str(pid), version=version+1, user_id=current.id, document=document))
        try:
            await db.commit()
        except IntegrityError:
            await db.rollback()
            raise conflict from None
        return {"version": version+1}
