"""HTTP contract checks without external services or database startup."""

from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import configure_mappers

from backend.auth import get_current_user
from backend.database import get_db
from backend.main import app, ai_service


@pytest.fixture
def client():
    original = app.dependency_overrides.copy()
    try:
        # No lifespan here. Live schema creation belongs to integration tests.
        yield TestClient(app)
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(original)


def test_api_contract(client):
    configure_mappers()
    assert client.get("/api/health").json()["status"] == "ok"
    assert client.get("/api/not-a-route").status_code == 404
    paths = client.get("/openapi.json").json()["paths"]
    for route in ("/api/auth/login", "/api/chat/stream", "/api/brain/ask",
                  "/api/protected/chat/message", "/api/protected/workflows"):
        assert "post" in paths[route]
    assert client.get("/api/protected/profile").status_code in (401, 403)


def test_talk_stream(client, monkeypatch):
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id="test-user")

    async def stream(messages, system_prompt=None, temperature=None, agent="planner"):
        assert messages[-1]["content"] == "hello"
        yield "Hi"

    monkeypatch.setattr(ai_service, "stream_completion", stream)
    response = client.post("/api/chat/stream", json={"talk_mode": True, "content": "hello"})
    assert response.headers["content-type"].startswith("text/event-stream")
    assert '"text": "Hi"' in response.text
    assert '"type": "done"' in response.text


@pytest.mark.parametrize("path", ["/api/chat/stream", "/api/protected/chat/message"])
def test_reject_foreign_session_before_write(client, path):
    db = AsyncMock()
    db.scalar.return_value = None
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id="test-user")
    app.dependency_overrides[get_db] = lambda: db
    response = client.post(path, json={"content": "hello", "sessionId": "other"})
    assert response.status_code == 404
    db.commit.assert_not_awaited()


def test_built_ui_routes(client):
    from pathlib import Path
    import re

    build = Path(__file__).resolve().parents[2] / "dist" / "public"
    if not (build / "index.html").is_file():
        pytest.skip("Build the JSX client to test production asset delivery")
    root = client.get("/")
    assert root.status_code == 200
    assert client.get("/brain").text == root.text
    script = re.search(r'src="(/assets/[^"]+\.js)"', root.text)
    assert script
    assert client.get(script[1]).status_code == 200


@pytest.mark.asyncio
async def test_knowledge_loop_binds_owner(monkeypatch):
    from backend.services import langgraph_agent_service as graph
    from langchain_core.messages import HumanMessage

    replies = iter(['{"tool":"knowledge_base","args":{"query":"rain"}}', "Water."])

    async def complete(messages, agent):
        return next(replies)

    retrieve = AsyncMock(return_value="Water.")
    monkeypatch.setattr(graph.ai_service, "chat_completion", complete)
    monkeypatch.setattr(graph.rag_service, "retrieve_context", retrieve)
    state = graph.AgentState(
        messages=[HumanMessage(content="Explain rain")], session_id="test",
        user_id="owner", agent="", metadata={}, rag_context="", tool_results=[],
        next="router", error=None,
    )
    result = await graph.build_agent_graph().ainvoke(
        state, config={"configurable": {"thread_id": "knowledge-test"}}
    )
    retrieve.assert_awaited_once_with(query="rain", owner_id="owner", top_k=4)
    assert result["messages"][-1].content == "Water."
