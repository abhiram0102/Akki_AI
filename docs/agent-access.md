# Agent workflows and tool access

[Back to AKKI](../README.md) · [Python agent graph](../backend/services/langgraph_agent_service.py)

## What AKKI agents can access

Chat and saved workflows use the same Python graph. A model can request a document lookup. The server checks the authenticated identity, current role and remaining call budget.

| Surface | Can do | Limits |
|---|---|---|
| Chat and saved workflow steps | Search the signed-in user's documents | Only `knowledge_base` is in the Python graph. The dispatcher checks the role, caller and five-call budget. |
| Direct API tool | Compute SHA-256 for up to 65,536 characters | Database role must be analyst or admin. The model cannot invoke this endpoint as a graph tool. Other direct tools remain disabled. |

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

## Optional browser integration

The paired browser is a separate, user-operated feature. The chat graph cannot invoke it as a tool. Pair only with a trusted Jupyter deployment. A token can grant access to files and kernels. Revoke it at the issuing server when finished. The optional proxy variable must point to an HTTPS prefix ending in `/proxy`.

## Tests

- [Dispatch tests](../backend/tests/test_agent_access.py) cover forged owner IDs, missing identities, unknown tools, unknown roles, iteration limits and pairing configuration.
- [API tests](../backend/tests/test_python_ui.py) cover session ownership, streaming, built assets and owner-bound retrieval.
- [Benchmark verification](../perf/verify.py) exercises token rejection, revocation, role checks and disabled tools against the isolated fixture.
