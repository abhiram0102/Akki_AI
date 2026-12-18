"""Parse static LangGraph declarations without importing any project modules."""
import ast
import keyword
import re
from typing import Literal
from fastapi.responses import StreamingResponse
from fastapi import Depends, HTTPException
from pydantic import BaseModel
import httpx


class Request(BaseModel):
    files: dict[str, str]
    mode: Literal["trace", "pipeline", "script", "suite", "parse", "connect", "disconnect", "insert", "add", "remove", "test", "run", "route", "invoke", "attach"] = "parse"
    edges: list[tuple[int, int]] = []
    steps: list[tuple[str, str]] = []
    parallel: bool = False
    binary: dict[str, str] = {}
    source: str = ""
    target: str = ""
    name: str = ""
    condition: str = ""
    module: str = ""
    input: dict | list = {}


def endpoint(x):
    if isinstance(x, ast.Name) and x.id in ("START", "END"):
        return x.id
    value = ast.literal_eval(x)
    if not isinstance(value,str):
        raise ValueError("Use literal node names.")
    return value


def catalog(files):
    functions = []
    def scan(parent, prefix=""):
        for item in ast.iter_child_nodes(parent):
            if isinstance(item, (ast.FunctionDef, ast.AsyncFunctionDef)):
                functions.append(dict(file=filename, fn=prefix+item.name,
                    line=item.lineno, end=item.end_lineno, top=not prefix,
                    args=ast.unparse(item.args), doc=ast.get_docstring(item) or "",
                    calls=sorted({ast.unparse(c.func) for c in ast.walk(item)
                                  if isinstance(c, ast.Call)})))
                scan(item, prefix+item.name+".")
            elif isinstance(item, ast.ClassDef):
                scan(item, prefix+item.name+".")
            elif isinstance(item, (ast.stmt, ast.ExceptHandler, ast.match_case)):
                scan(item, prefix)
    for filename, body in files.items():
        if filename.endswith(".py"):
            scan(ast.parse(body, filename=filename))
    return functions


def diagram(req):
    functions = catalog(req.files)
    code=req.files.get("workflow.py","")
    tree=ast.parse(code)
    vertices={"START":{}, "END":{}}
    links=[]
    calls={}
    imports = {a.asname or a.name: (f"{stmt.module}.py", a.name)
               for stmt in tree.body if isinstance(stmt, ast.ImportFrom)
               for a in stmt.names}
    def locate(fn):
        key = imports.get(fn, ("workflow.py",fn))
        return next((v for v in functions if (v["file"],v["fn"])==key and v["top"]), {})
    compile_line=None
    for stmt in tree.body:
        call=getattr(stmt,"value",None)
        if not isinstance(call,ast.Call) or not isinstance(call.func,ast.Attribute):
            continue
        if not isinstance(call.func.value,ast.Name) or call.func.value.id!="builder":
            continue
        op=call.func.attr
        args=call.args
        if op=="compile":
            compile_line=stmt.lineno
        if op=="add_node":
            name=endpoint(args[0])
            if name in vertices:
                raise ValueError("Duplicate node "+name)
            fn=ast.unparse(args[1])
            vertices[name]={"fn":fn,**locate(fn),"declaration":stmt.lineno}
            calls[name]=stmt
        if op in ("add_edge","add_conditional_edges"):
            source=endpoint(args[0])
            paths={"":endpoint(args[1])} if op=="add_edge" else ast.literal_eval(args[2])
            if not isinstance(paths,dict) or not all(isinstance(x,str) and isinstance(y,str) for x,y in paths.items()):
                raise ValueError("Use a literal string route map.")
            for label,target in paths.items():
                links.append(dict(source=source,target=target,label=label,line=stmt.lineno,end=stmt.end_lineno,
                                  router=ast.unparse(args[1]) if op!="add_edge" else ""))
    if not compile_line and req.mode=="parse":
        return dict(nodes={},links=[],functions=functions,files=req.files)
    if not compile_line:
        raise ValueError("Use a top-level graph = builder.compile(...) in workflow.py.")
    if any(e["source"] not in vertices or e["target"] not in vertices for e in links):
        raise ValueError("Declare both nodes before connecting them.")
    if req.mode=="parse":
        return dict(nodes=vertices,links=links,functions=functions,files=req.files)
    lines=code.splitlines(keepends=True)
    added=[]
    delete=set()
    a,b,n=req.source,req.target,req.name
    def literal(v):
        return v if v in ("START","END") else repr(v)
    def connect(x,y):
        if x=="END" or y=="START" or x==y:
            raise ValueError("Invalid direction.")
        added.append(f"builder.add_edge({literal(x)}, {literal(y)})\n")
    if req.mode in ("insert","add"):
        if not re.fullmatch("[a-z][a-z0-9_]{0,40}",n) or keyword.iskeyword(n) or n in vertices or any(v["fn"]==n for v in functions) or n in imports:
            raise ValueError("Use a unique lowercase Python identifier.")
        req.files["agents.py"] = req.files.get("agents.py","") + f'\n\ndef {n}(state):\n    return state\n'
        added.extend([f"from agents import {n}\n",f"builder.add_node({n!r}, {n})\n"])
    if req.mode=="attach":
        module=req.module
        if not any(v["top"] and v["file"]==module+".py" and v["fn"]==n for v in functions):
            raise ValueError("Select a top-level function.")
        if n in vertices or n in ("builder","graph") or not module.isidentifier() or keyword.iskeyword(module):
            raise ValueError("Use a unique node name and valid module.")
        if module != "workflow" and imports.get(n)!=(module+".py",n):
            if any(isinstance(x,ast.Name) and x.id==n for x in ast.walk(tree)) or locate(n) or n in imports:
                raise ValueError("Name already used in workflow.py")
            added.append(f"from {module} import {n}\n")
        added.append(f"builder.add_node({n!r}, {n})\n")
    # A new workspace has just the identity path. Replace it, never fork it.
    if req.mode in ("add","attach") and len(vertices)==2 and len(links)==1:
        direct=links[0]
        if (direct["source"],direct["target"])==("START","END") and not direct["router"]:
            delete.update(range(direct["line"],direct["end"]+1))
            connect("START",n)
            connect(n,"END")
    if req.mode in ("disconnect","insert","remove","route"):
        if req.mode=="remove":
            if n not in calls:
                raise ValueError("Select a function node.")
            delete.update(range(calls[n].lineno,calls[n].end_lineno+1))
            before=[e["source"] for e in links if e["target"]==n]
            after=[e["target"] for e in links if e["source"]==n]
            if len(before)==len(after)==1 and before!=after and not any(
                    (e["source"],e["target"])==(before[0],after[0]) for e in links):
                connect(before[0],after[0])
        for e in links:
            if (req.mode=="remove" and n in [e["source"],e["target"]]) or (req.mode!="remove" and (a,b)==(e["source"],e["target"])):
                if e["router"]:
                    if req.mode!="route" or req.condition!=e["label"]:
                        if req.mode=="route":
                            continue
                        raise ValueError("Edit conditional routes in workflow.py or use Redirect.")
                    if n not in vertices or n=="START":
                        raise ValueError("Choose a valid target")
                    paths={x["label"]:x["target"] for x in links if x["line"]==e["line"]}
                    paths[req.condition]=n
                    added.append(f'builder.add_conditional_edges({literal(a)}, {e["router"]}, {paths!r})\n')
                delete.update(range(e["line"],e["end"]+1))
    if req.mode=="connect":
        if any((a,b)==(e["source"],e["target"]) for e in links):
            raise ValueError("Already connected")
        connect(a,b)
    if req.mode=="insert":
        connect(a,n)
        connect(n,b)
    if req.mode in ("insert","disconnect","route") and not delete:
        raise ValueError("Connection changed. Select it again.")
    req.files["workflow.py"]="".join(("".join(added) if i==compile_line else "")+line
                                    for i,line in enumerate(lines,1) if i not in delete)
    req.mode="parse"
    return diagram(req)


def install_python(app,user):
    @app.post("/api/protected/python-studio")
    async def action(req:Request,current=Depends(user)):
        repository = req.mode in ("trace","pipeline","script","suite")
        if repository:
            if len(req.files)+len(req.binary)>10000 or sum(len(x.encode()) for x in
                    [*req.files.values(), *req.binary.values()])>42000000:
                raise HTTPException(413,"Run up to 10,000 files and 42 MB including encoded binaries.")
            if any(not re.fullmatch(r'[^\\:\x00-\x1f]{1,500}',path) or
                   any(p in ("",".","..") for p in path.split("/"))
                   for path in [*req.files,*req.binary]):
                raise HTTPException(422,"Invalid repository path.")
        elif req.binary or req.steps:
            raise HTTPException(422,"Use repository execution for binary files and pipelines.")
        elif not 1<=len(req.files)<=48 or sum(map(len,req.files.values()))>150000:
            raise HTTPException(413,"Use up to 48 project files and 150,000 characters.")
        if not repository and not all(re.fullmatch(r'[a-zA-Z_][a-zA-Z0-9_]{0,60}\.(py|json|txt|csv|md|yaml|yml|xml|tsv|sql|toml|jsonl)',k) for k in req.files):
            raise HTTPException(422,"Use simple filenames and supported project extensions.")
        if req.mode=="trace":
            if not 1<=len(req.steps)<=128 or len(req.edges)>512:
                raise HTTPException(422,"Select up to 128 functions and 512 connections.")
            async def stream():
                async with httpx.AsyncClient(timeout=32,trust_env=False) as client:
                    async with client.stream("POST","http://python-studio:8080/run",json=req.model_dump()) as response:
                        response.raise_for_status()
                        async for chunk in response.aiter_bytes():
                            yield chunk
            return StreamingResponse(stream(),media_type="application/x-ndjson",headers={"X-Accel-Buffering":"no"})
        if repository or req.mode in ("run","test","invoke"):
            try:
                async with httpx.AsyncClient(timeout=32,trust_env=False) as client:
                    r=await client.post("http://python-studio:8080/run",json=req.model_dump())
                    if r.status_code==400:
                        raise HTTPException(422,"Check paths, package names, selected targets and payload size.")
                    r.raise_for_status()
                    return r.json()
            except httpx.HTTPError:
                raise HTTPException(503,"Python worker unavailable or busy. Retry after the current run.")
        try:
            return diagram(req)
        except (SyntaxError,ValueError,TypeError,IndexError,KeyError,RecursionError,AttributeError) as e:
            raise HTTPException(422,str(e)[:300] or "Unsupported Python declaration")
