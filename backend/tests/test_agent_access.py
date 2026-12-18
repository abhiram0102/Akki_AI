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


@pytest.mark.parametrize("agent,name,args,expected", [
    ("sigma", "calculate", {"a": "0.1", "op": "add", "b": "0.2"}, "0.3"),
    ("creator", "text_stats", {"text": "one two"}, '"words": 2'),
    ("analyst", "json_summary", {"text": '{"ok":true}'}, '"ok": "bool"'),
])
def test_real_local_dispatch_with_scripted_model(agent, name, args, expected):
    import json
    import uuid
    replies = AsyncMock(side_effect=[json.dumps({"tool": name, "args": args}), "Finished"])
    with patch.object(graph.ai_service, "chat_completion", replies):
        result = asyncio.run(graph.process_message("Check", str(uuid.uuid4()), "alice",
                             context={"requested_agent": agent}))
    assert result["agent"] == agent
    assert result["content"] == "Finished"
    assert result["toolCalls"][0]["status"] == "success"
    assert "args" not in result["toolCalls"][0]
    assert expected in replies.await_args.kwargs["messages"][-1]["content"]
    assert name in replies.await_args.kwargs["system_prompt"]


def test_permissions_match_catalogue_and_reject_prose():
    from backend.services.agent_tools import AGENTS, TOOLS
    for role, profile in AGENTS.items():
        prompt = graph._react_system_prompt(role, "")
        assert set(graph._allowed_tool_names(role)) == set(profile.tools)
        for name in TOOLS:
            assert (f"- {name}:" in prompt) == (name in profile.tools)
    assert graph._parse_tool_call('Example: {"tool":"calculate","args":{}}') is None


@pytest.mark.parametrize("role,name,args,status", [
    ("tutor", "json_summary", {"text": "{}"}, None),
    ("sigma", "calculate", {"a": 1, "op": "divide", "b": 0}, "invalid"),
    ("sigma", "calculate", {"a": "1e999", "op": "multiply", "b": 1}, "invalid"),
    ("creator", "text_stats", {"text": "x" * 16001}, "invalid"),
    ("analyst", "json_summary", {"text": "{"}, "invalid"),
])
def test_reject_bad_calls(role, name, args, status):
    state = {"agent": role, "user_id": "alice", "messages": [],
             "metadata": {"pending_tool": {"tool": name, "args": args}}}
    calls = asyncio.run(graph.tool_execution_node(state))["metadata"]["tool_calls"]
    assert (calls[0]["status"] if calls else None) == status
