# Agent workflows and tool access

[Back to AKKI](../README.md) · [Python agent graph](../backend/services/langgraph_agent_service.py)

## Choose a workflow role

Open **Agents** at `/agents`, select a role and choose **Use example** or enter a task. **Run task** starts a new authenticated session. The activity list shows the tool, outcome and elapsed time, including when no tool ran. A role is a set of model instructions and permissions. AKKI uses a single model loop per step.

| Workflow role | My documents | Arithmetic | Text statistics | JSON structure |
|---|:---:|:---:|:---:|:---:|
| Planner | ✓ | ✓ | | |
| Defender | ✓ | | | ✓ |
| Analyst | ✓ | ✓ | | ✓ |
| Researcher | ✓ | | ✓ | |
| Creator | ✓ | | ✓ | |
| Tutor | ✓ | ✓ | | |
| Coding assistant | ✓ | | ✓ | ✓ |
| Sigma | ✓ | ✓ | | |

[The permission registry](../backend/services/agent_tools.py) drives the model prompt, dispatcher and `GET /api/agents`. A saved step uses its registered role. An unrecognized legacy step falls back to keyword routing. Explicit unknown roles sent to the chat API return HTTP 422. Each turn or step permits at most five tool attempts.

- **knowledge_base** retrieves up to four passages using the signed-in user's ID. Empty retrieval is recorded separately. Only a nonempty result sets `ragUsed`.
- **calculate** supports addition, subtraction, multiplication and division of two bounded decimals. No expressions or code are evaluated.
- **text_stats** counts characters, whitespace-separated words and lines.
- **json_summary** reports the top-level type, size and up to 24 field names and types. Both text tools accept at most 16,000 characters.

Tool activity omits raw arguments. Chat text is still stored and the model receives tool observations. Do not paste secrets. Model access requires a configured provider. Graph checkpoints are process-local.

## Which requests run tools?

| Surface | Behavior |
|---|---|
| `POST /api/protected/chat/message` | Runs the graph. The optional `agent` field chooses a registered role. |
| Saved workflows | Run the graph once per step, passing the prior response forward. |
| `POST /api/chat/stream` | Uses a separate persona path. Normal chat can prefetch memory and documents. Talk mode skips that retrieval. Neither invokes the workflow dispatcher. |
| `POST /api/tools/execute` | Direct SHA-256 hashing for authenticated analysts and admins. This endpoint is outside the model's tool list. |

The seven streaming personas are NEXUS, GHOST, PHANTOM, SENTINEL, DISSECT, MENTOR and ARCHIVE. Their names do not grant execution permissions. None of the graph tools can browse the web, run shell commands or execute submitted code.

## Example workflow

A user asks for a summary of uploaded notes. The assistant requests a document search with a query. The server supplies the user ID from the authenticated session, ignoring any owner ID in the model's arguments. It returns a document excerpt to the reasoning step. A later workflow step can use the previous answer as input.

```mermaid
flowchart TD
    U[Authenticated request] --> A[Check workflow and session ownership]
    A --> B[Choose registered role or route by message]
    B --> C[Reason about the next step]
    C --> D{Allowed tool within budget?}
    D -->|Document lookup| E[Retrieve with server-provided owner]
    D -->|Local operation| L[Validate arguments and calculate]
    L --> C
    E --> C
    D -->|No| F[End turn without another tool call]
    F --> G{More workflow steps?}
    G -->|Yes| B
    G -->|No| H[Complete]
```

## Optional browser integration

The paired browser is a separate, user-operated feature. The chat graph cannot invoke it as a tool. Pair only with a trusted Jupyter deployment. A token can grant access to files and kernels. Revoke it at the issuing server when finished. The optional proxy variable must point to an HTTPS prefix ending in `/proxy`.

## Tests

- [Dispatch tests](../backend/tests/test_agent_access.py) cover forged owner IDs, missing identities, unknown tools, unknown roles, iteration limits and pairing configuration.
- [API tests](../backend/tests/test_python_ui.py) cover session ownership, streaming, built assets and owner-bound retrieval.
- [Benchmark verification](../perf/verify.py) exercises token rejection, revocation, role checks and disabled tools against the isolated fixture.
