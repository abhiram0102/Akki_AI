# Agent workflows and tool access

[Back to AKKI](../README.md) · [Python agent graph](../backend/services/langgraph_agent_service.py) · [Studio controller](../studio/agent.mjs) · [Studio guide](../studio/AGENT_RUNTIME.md)

## Two execution paths

A chat message and a Studio mission have different permissions. The FastAPI workflow passes an authenticated user and a session to a Python graph. Studio keeps a versioned project and a tool profile in the client. The client asks a paired model for a decision, then validates the proposed action.

| Surface | Can do | Limits |
|---|---|---|
| Chat and saved workflow steps | Search the signed-in user's documents | Only `knowledge_base` is in the Python graph. The dispatcher checks the role, caller and five-call budget. |
| Direct API tool | Compute SHA-256 for up to 65,536 characters | Database role must be analyst or admin. The model cannot invoke this endpoint as a graph tool. Other direct tools remain disabled. |
| Studio inspection | List, read and search code, follow symbols and graph references | Profile permissions apply. Inspection rejects file creation and patches. Inspection alone does not disable execution tools. |
| Studio changes | Create or patch files, run code or pytest | Manual mode pauses for review. Enabling automatic drafts preauthorizes draft edits and eligible checks. Review before applying drafts. |
| Studio research | Browse HTTPS pages or query supported research services | Requires review even in automatic mode. External services may receive the query. |
| Delegated review | Ask an architect, reviewer or tester to inspect a problem | Permissions are a subset of the parent profile. Only an automatic tester can inherit run and pytest. Each specialist gets at most six calls within the parent budget. |

## Example workflow

A user asks for a summary of uploaded notes. The assistant requests a document search with a query. The server supplies the user ID from the authenticated session, ignoring any owner ID in the model's arguments. It returns a document excerpt to the reasoning step. A later workflow step can use the previous answer as input.

```mermaid
flowchart TD
    U[Authenticated request] --> A[Check workflow and session ownership]
    A --> B[Choose registered role or route by message]
    B --> C[Reason about the next step]
    C --> D{Allowed document call within budget?}
    D -->|Yes| E[Retrieve with server-provided owner]
    E --> C
    D -->|No| F[End turn without another tool call]
    F --> G{More workflow steps?}
    G -->|Yes| B
    G -->|No| H[Complete]
```

## What to verify before enabling tools

Studio approval dialogs are client-side controls. They do not establish a server-side approval record. Restrict access to the API and workers. Use trusted projects and disposable data. Do not treat a container as a complete security boundary for untrusted code. A paired Jupyter token can grant access to files and kernels. Pair only with a trusted deployment and revoke the token at the issuing server when finished.

The paired model, browser worker and external providers require separate services. No provider credentials or private Jupyter host are included. The optional proxy variable is an HTTPS prefix ending in `/proxy`. Without it the pairing API refuses connection.

### Evidence

- [Dispatch tests](../backend/tests/test_agent_access.py) cover forged owner IDs, missing identities, unknown tools, unknown roles, iteration limits and pairing configuration.
- [API tests](../backend/tests/test_python_ui.py) cover session ownership, streaming, built assets and owner-bound retrieval.
- [Studio tests](../studio/agent.test.mjs) cover approval, draft verification, browser navigation and delegated permissions.
- [Benchmark verification](../perf/verify.py) exercises token rejection, revocation, role checks and disabled tools against the isolated fixture.
