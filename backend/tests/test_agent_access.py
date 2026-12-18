import asyncio
from unittest.mock import AsyncMock, patch
import pytest
from backend.services import langgraph_agent_service as graph


@pytest.mark.parametrize("agent,owner,tool,count,permitted", [
    ("planner", "alice", "knowledge_base", 0, True),
    ("planner", "alice", "knowledge_base", 5, False),
    ("planner", "alice", "sha256", 0, False),
    ("planner", "", "knowledge_base", 0, False),
    ("unknown", "alice", "knowledge_base", 0, False),
])
def test_dispatch_is_scoped(agent, owner, tool, count, permitted):
    state = dict(agent=agent, user_id=owner, messages=[], metadata={
        "tool_iterations": count,
        "pending_tool": {"tool": tool, "args": {"query": "notes", "owner_id": "bob"}},
    })
    with patch.object(graph.rag_service, "retrieve_context", new=AsyncMock(return_value="ok")) as lookup:
        result = asyncio.run(graph.tool_execution_node(state))
        if permitted:
            lookup.assert_awaited_once_with(query="notes", owner_id="alice", top_k=4)
        else:
            lookup.assert_not_awaited()
        assert result["metadata"]["pending_tool"] is None


def test_workflow_role_must_be_registered():
    for role, expected in [("tutor", "tutor"), ("unknown", "planner")]:
        result = asyncio.run(graph.router_node({"messages": [], "metadata": {"workflow_agent": role}}))
        assert result["agent"] == expected


def test_unconfigured_pairing_rejected(monkeypatch):
    from fastapi import HTTPException
    from backend.services.gemma_host import proxy_url
    for prefix in ("", "http://example.org/proxy", "https://user@example.org/proxy"):
        monkeypatch.setenv("AKKI_JUPYTER_PROXY", prefix)
        with pytest.raises(HTTPException):
            proxy_url(8770)
    monkeypatch.setenv("AKKI_JUPYTER_PROXY", "https://example.org/path/proxy/")
    assert proxy_url(8770) == "https://example.org/path/proxy/8770/"


def test_no_anonymous_workspace_history():
    from backend.main import _get_workspace_records
    session = AsyncMock()
    assert asyncio.run(_get_workspace_records(session, "coding", "analysis")) == []
    session.execute.assert_not_awaited()


def test_missing_retrieval_dependency_does_not_fabricate_a_source():
    from types import SimpleNamespace
    from fastapi import HTTPException
    from backend.main import rag_query
    request = SimpleNamespace(json=AsyncMock(return_value={"query": "notes"}))
    with patch.object(graph.rag_service, "query", new=AsyncMock(side_effect=ImportError)):
        with pytest.raises(HTTPException) as error:
            asyncio.run(rag_query(request, SimpleNamespace(id="alice")))
    assert error.value.status_code == 503
