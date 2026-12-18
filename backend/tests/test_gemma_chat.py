import asyncio
from unittest.mock import AsyncMock

from backend.services.gemma_chat import execute, run, answer, SEPARATOR


def test_correction_and_limit():
    turns = []
    bad = '{"tool":"calculate","op":"divide","a":5,"b":0}'
    good = '{"tool":"calculate","op":"multiply","a":0.1,"b":3}'
    model = AsyncMock(side_effect=[bad, good, "0.3"])
    assert asyncio.run(run(turns, "", model)) == "0.3"
    assert "error" in turns[1]["content"]
    assert '"0.3"' in turns[3]["content"]
    loop = AsyncMock(return_value=bad)
    assert "limit" in asyncio.run(run([], "", loop))
    assert loop.await_count == 4


def test_scope():
    lookup = {"tool": "find_passage", "query": "alpha"}
    assert execute(lookup, "Beta\nAlpha") == {"matches": [{"id": 2, "text": "Alpha"}]}
    assert execute(lookup, "") == {"matches": []}
    assert "error" in execute(dict(lookup, path="other"), "Alpha")
    assert "error" in execute({"tool": "unknown"}, "")
    assert "error" in execute(dict(tool="calculate", op="add", a="NaN", b=1), "")


def test_local_provider(monkeypatch):
    import httpx
    from backend.services import ai_service
    monkeypatch.setenv("AKKI_CHAT_PROVIDER", "gemma")
    monkeypatch.setenv("AKKI_GEMMA_PORT", "8001")
    monkeypatch.setattr(ai_service, "client", None)
    calls = []

    async def post(self, url, json):
        assert url == "http://127.0.0.1:8001/v1/chat/completions"
        calls.append(json["messages"][-1]["content"])
        assert "secret passage" not in json["messages"][0]["content"]
        text = '{"tool":"find_passage","query":"passage"}' if len(calls)==1 else "Found [1]"
        return httpx.Response(200, request=httpx.Request("POST", url),
                              json={"choices": [{"message": {"content": text}}]})
    monkeypatch.setattr(httpx.AsyncClient, "post", post)

    async def chat():
        stream = ai_service.ai_service.stream_completion(
            [{"role": "user", "content": "Find it"}], "AKKI"+SEPARATOR+"secret passage")
        return [part async for part in stream]

    assert asyncio.run(chat()) == ["Found [1]"]
    assert "secret passage" in calls[1]
