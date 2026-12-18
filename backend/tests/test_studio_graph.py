from backend.services.python_studio import Request, diagram


def workspace():
    return {
        "workflow.py": "builder = StateGraph(dict)\nbuilder.add_edge(START, END)\ngraph = builder.compile()\n",
        "tools.py": "def cost(state):\n    return sum(state['values'])\n",
        "rules.json": '{"factor": false}',
    }


def test_attach_and_detach_first_function():
    graph = diagram(Request(files=workspace(), mode="attach", module="tools", name="cost"))
    assert graph["nodes"]["cost"]["file"] == "tools.py"
    assert [(e["source"], e["target"]) for e in graph["links"]] == [
        ("START", "cost"), ("cost", "END")]
    assert graph["functions"][0]["calls"] == ["sum"]
    assert graph["files"]["rules.json"] == workspace()["rules.json"]
    restored = diagram(Request(files=graph["files"], mode="remove", name="cost"))
    assert len(restored["links"]) == 1
    assert restored["links"][0]["target"] == "END"
    assert restored["files"]["tools.py"] == workspace()["tools.py"]


def test_nested_symbols_without_workflow():
    result = diagram(Request(files={"utils.py": "class A:\n    async def run(self):\n        def local(): pass\n"}))
    assert [v["fn"] for v in result["functions"]] == ["A.run", "A.run.local"]
    assert not any(v["top"] for v in result["functions"])
    assert result["nodes"] == {}


def test_insert_preserves_arbitrary_state():
    g = diagram(Request(files=workspace(), mode="insert", source="START", target="END", name="audit"))
    assert 'return state' in g["files"]["agents.py"]
    assert len(g["links"]) == 2
    assert diagram(Request(files=g["files"]))["links"] == g["links"]
