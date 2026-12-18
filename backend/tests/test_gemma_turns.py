from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock
from uuid import uuid4
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from backend.services.gemma_turns import install_gemma_turns, Turn, review


def test_review():
    r = review(Turn(question="python script",answer="```python\nprint(1)\n```"))
    assert r["artifacts"] == [{"language":"python","text":"print(1)\n"}]
    assert r["passed"] == 3
    broken = review(Turn(question="python script",answer="```python\nprint(",partial=True,browser=True))
    assert broken["passed"] == 0


def test_turn_storage():
    db = Mock(flush=AsyncMock(),commit=AsyncMock(),execute=AsyncMock())
    user = SimpleNamespace(id=str(uuid4()))
    app = FastAPI()
    owner = AsyncMock()
    install_gemma_turns(app,lambda:db,lambda:user,owner)
    client = TestClient(app)
    url = "/api/protected/gemma/"
    body = {"question":"Remember tulips","answer":"Tulips."}
    sid = client.post(url+"turns",json=body).json()["sessionId"]
    rows = [c.args[0] for c in db.add.call_args_list]
    assert rows[0].owner_id == user.id
    assert rows[1].created_at < rows[2].created_at
    assert db.commit.await_count == 1
    query = Mock()
    query.scalars.return_value.all.return_value = rows[:0:-1]
    db.execute.return_value = query
    assert client.get(url+sid+"/context").json()["turns"][0]["question"] == body["question"]
    owner.assert_awaited_with(db,sid,user.id)
    owner.side_effect = HTTPException(404)
    assert client.get(url+sid+"/context").status_code == 404
    assert client.post(url+"turns",json=dict(body,sessionId=sid)).status_code == 404
    assert db.commit.await_count == 1
