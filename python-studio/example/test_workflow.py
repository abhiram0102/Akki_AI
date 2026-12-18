from main import run


def test_normal():
    assert run({"text": " Billing   question "})["result"] == "Support queue | billing question"


def test_outage():
    assert run({"text": " API Outage "})["result"] == "Page on-call | api outage"


def test_callback():
    from langfuse.langchain import CallbackHandler
    from workflow import graph
    response = graph.invoke({"text":"test"}, config={"configurable":{"thread_id":"trace"},
                            "callbacks":[CallbackHandler()]})
    assert response["priority"] == "normal"
