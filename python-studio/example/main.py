import json
import os
import sys
import time
from workflow import graph


def run(ticket):
    config = {"configurable": {"thread_id": "demo"}, "recursion_limit": 30}
    if os.getenv("LANGFUSE_PUBLIC_KEY") and os.getenv("LANGFUSE_SECRET_KEY"):
        from langfuse.langchain import CallbackHandler
        config["callbacks"] = [CallbackHandler()]
    started = time.perf_counter()
    for update in graph.stream(ticket, config=config, stream_mode="updates"):
        for name, change in update.items():
            print(json.dumps({"node": name, "change": change,
                              "elapsed_ms": round((time.perf_counter()-started)*1000, 2)}))
    return graph.get_state(config).values


if __name__ == "__main__":
    data = json.load(sys.stdin) if not sys.stdin.isatty() else {"text": "Service outage"}
    print(json.dumps({"result": run(data)}))
    if os.getenv("LANGFUSE_PUBLIC_KEY") and os.getenv("LANGFUSE_SECRET_KEY"):
        from langfuse import get_client
        get_client().flush()
