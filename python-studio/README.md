# AKKI Python Studio

Open http://localhost/studio/index.html while signed into AKKI. Select agents.py and request an edit. Review the diff and choose Test → run → apply. The worker runs pytest first and then main.py against the JSON input. Save creates a new revision. Export ZIP includes the last console output. The separate training export contains the latest successful proposal and its full prompt, including source and project context. Review for private data before use.

## Graph contract

workflow.py defines a top-level builder and graph = builder.compile(...). Use explicit builder.add_node("name", function), builder.add_edge(START, "name") and builder.add_conditional_edges("name", router, {"label":"destination"}). Keep each declaration on its own lines. Use unique function names across modules. Dynamic loops, aliases, nested builders and computed destinations need hand editing. The diagram only covers static declarations. Use agents.py for generated functions. The runtime supports flat Python modules and the dependencies in example/requirements.txt. Each run starts a new process. InMemorySaver lasts for that process.

## Running the exported project

In a clean Python 3.12 environment install requirements.txt, then run pytest and pipe input.json to python main.py. For trusted code only, set LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and LANGFUSE_BASE_URL in that environment to enable external traces. The Studio worker blocks network access and does not receive credentials. Use a dedicated local development installation. This container shares a kernel with its host and is unsuitable for untrusted public multi-tenant execution.

## Jupyter training experiment

Use an independent GPU kernel with a fresh copy of the patched model and its tokenizer. Never pass the serving instance. Review the JSONL and keep validation data separate. The trainer ranks text input normalization weights by gradient signal, updates four tensors directly with FP32 optimizer copies, then restores original values. This is a small experiment. It does not extend positional embeddings. It leaves the training copy frozen except for the selected tensors. A candidate contains only replacement tensors and requires the identical base checkpoint and patch. Do not promote a candidate based solely on validation loss.

```python
import json, tune
from pathlib import Path
reviewed = [json.loads(line) for line in Path("reviewed.jsonl").read_text().splitlines() if line.strip()]

def encode(prompt, answer):
    turns = [dict(role="user", content=prompt)]
    prefix = tokenizer.apply_chat_template(turns, tokenize=False, add_generation_prompt=True)
    whole = tokenizer.apply_chat_template(turns + [dict(role="assistant", content=answer)], tokenize=False)
    ids = tokenizer.encode(whole, add_special_tokens=False)
    start = tokenizer.encode(prefix, add_special_tokens=False)
    assert ids[:len(start)] == start, "Adapt to the serving template before training"
    return ids, len(start)

report = tune.train(model, encode, "trial-001", reviewed=reviewed)
print(report)
```

Use tune.evaluate(generate, lambda s: len(tokenizer.encode(s))) with a deterministic generate function returning only the completion. Compare both checkpoints with identical prompts, actual pytest outcomes in a sandbox, and additional unseen projects before deployment. AST equality is a strict reference metric. It can reject other correct solutions.

## Development

Run npm ci and npm run build in studio. Run node python-test.mjs and npm test there. Build the python-studio Compose service and restart the backend. The runtime is defined in docker-compose.override.yml. The backend integration scripts check.py and recall_check.py use a single paired development instance and consume inference time.
