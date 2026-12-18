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

    async def complete(messages, agent, system_prompt):
        assert "knowledge_base" in system_prompt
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


def test_agent_directory_and_real_chat_dispatch(client, monkeypatch):
    from backend.services.agent_tools import AGENTS
    from backend.services import langgraph_agent_service as graph

    directory = client.get("/api/agents").json()
    assert {a["id"]: a["capabilities"] for a in directory} == {
        role: list(profile.tools) for role, profile in AGENTS.items()
    }
    session = SimpleNamespace(add=lambda _: None, commit=AsyncMock(), refresh=AsyncMock())
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id="owner")
    app.dependency_overrides[get_db] = lambda: session
    complete = AsyncMock(side_effect=[
        '{"tool":"calculate","args":{"op":"multiply","a":12,"b":45}}',
        "540 minutes",
    ])
    monkeypatch.setattr(graph.ai_service, "chat_completion", complete)
    url = "/api/protected/chat/message"
    assert client.post(url, json={"content":"hello","agent":"unknown"}).status_code == 422
    session.commit.assert_not_awaited()
    answer = client.post(url, json={"content":"12 times 45", "agent":"sigma"}).json()["assistantMessage"]
    assert answer["agent"] == "sigma"
    assert answer["toolCalls"][0]["tool"] == "calculate"
    assert answer["toolCalls"][0]["status"] == "success"
    assert "540" in complete.await_args.kwargs["messages"][-1]["content"]
    assert answer["metadata"]["ragUsed"] is False


def test_document_use_is_reported(client, monkeypatch):
    from backend.services import langgraph_agent_service as graph

    session = SimpleNamespace(add=lambda _: None, commit=AsyncMock(), refresh=AsyncMock())
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id="owner")
    app.dependency_overrides[get_db] = lambda: session
    complete = AsyncMock(side_effect=[
        '{"tool":"knowledge_base","args":{"query":"dates","owner_id":"other"}}',
        "Monday",
    ])
    lookup = AsyncMock(return_value="Monday")
    monkeypatch.setattr(graph.ai_service, "chat_completion", complete)
    monkeypatch.setattr(graph.rag_service, "retrieve_context", lookup)
    answer = client.post("/api/protected/chat/message", json={
        "content":"When?", "agent":"researcher"
    }).json()["assistantMessage"]
    lookup.assert_awaited_once_with(query="dates", owner_id="owner", top_k=4)
    assert answer["metadata"]["ragUsed"] is True
