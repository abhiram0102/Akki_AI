# AKKI AI

AKKI AI is a workspace for asking questions about documents, exploring connections between concepts, and reviewing AI-assisted code changes. A React client talks to FastAPI. PostgreSQL stores documents, users and workflows. Neo4j powers a separate knowledge graph. Studio adds a project editor with reviewable agent actions.

[Architecture](#follow-a-request) · [Agent permissions](docs/agent-access.md) · [Run the application](#run-the-application) · [Performance study](perf/README.md) · [Raw results](perf/mixed-60-165.txt)

![AKKI measured 157.17 completed requests per second. SHA-256 p95 was 299.5 ms and simulated SSE completion p95 was 589.9 ms.](docs/benchmark.svg)

## What changed under load?

A chat stream can spend most of its lifetime waiting for the next token. Keeping a database connection open during that wait leaves fewer connections for other people. In the first load test, the API reached its two-CPU limit and PostgreSQL showed 25 idle transactions. k6 dropped 3,193 scheduled requests.

I combined identity and revocation checks into one query, released the database session before the talk-mode stream, and applied security headers directly to the ASGI response. I also preallocated the load generator's virtual users to avoid creating them during traffic.

| 60-second experiment | Offered / s | Completed / s | Tool p95 | Stream p95 | Failed / dropped |
|---|---:|---:|---:|---:|---:|
| [Baseline](perf/baseline.txt) | 150 | 90.68 | 3,860 ms | 4,200 ms | 425 / 3,193 |
| [API changes](perf/optimized-first.txt) | 150 | 142.66 | 252 ms | 544 ms | 0 / 12 |
| [Preallocated load generator](perf/mixed-60.txt) | 150 | 142.90 | 460 ms | 822 ms | 0 / 0 |
| [Higher offered load](perf/mixed-60-165.txt) | 165 | **157.17** | **300 ms** | **590 ms** | **0 / 0** |

**Standalone replay.** The [standalone Docker run](perf/replay-360.txt) completed 156.88 requests/s with zero failures or drops. Tool p95 was 763 ms and stream p95 was 1.06 s. The [experiment log](perf/README.md) also includes a replay that missed the no-drop target.

**How to read the result.** The last row combines two routes in equal proportions. Each request used a real JWT and PostgreSQL lookup. One route computed SHA-256. The other streamed three synthetic chunks, each delayed by 50 ms. The p95 is the time within which 95% of valid responses finished. The experiment excludes live inference, document retrieval and login. Only the API container had the 2-vCPU and 4-GiB limits. Results vary between runs.

## Follow a request

### Ask a document question

Suppose you upload a report and ask, “Which milestone was delayed?” AKKI splits the report into passages. With Ollama embeddings enabled, it requests vectors in groups of five. The protected query route chooses a budget of four to twelve passages when the caller omits `topK`. Missing embeddings trigger an owner-scoped text search.

Only cosine matches above 0.85 can skip relevance grading. The service classifies the evidence as correct, ambiguous or incorrect. If Tavily is configured, weak evidence can send a rewritten query to web search.

```mermaid
flowchart LR
    UI[React workspace] --> API[FastAPI authentication]
    API --> R[Document query]
    R --> P[(PostgreSQL)]
    P --> G[Grade evidence]
    G -->|Strong evidence| M[Generate and check answer]
    G -->|Weak evidence| W[Optional web search]
    W --> M
    M --> UI
    API --> B[Brain questions]
    B --> N[(Neo4j)]
    API --> A[Workflow graph]
    A -->|Owner-scoped lookup| P
```

| Explore the implementation | What to look for |
|---|---|
| [Client](client/src/App.jsx) · [Chat](client/src/components/chat/chat-interface.jsx) | Navigation, chat and interactive views |
| [FastAPI](backend/main.py) · [Authentication](backend/auth.py) | JWT verification, session ownership, streaming and tool access |
| [Retrieval](backend/services/rag_service.py) · [Router](backend/services/rag_router.py) | Embedding batches, grading, query rewriting and provider failover |
| [Graph reasoning](backend/services/brain_reasoning.py) · [Provenance](backend/services/brain_provenance.py) | How relationships are inferred and traced to sources |
| [Workflows](backend/services/workflow_service.py) · [Agent graph](backend/services/langgraph_agent_service.py) | Saved steps, bounded tool calls and owner checks |
| [Studio](studio/AGENT_RUNTIME.md) · [Access matrix](docs/agent-access.md) | Drafts, specialist permissions, approvals and execution limits |

### Watch an authenticated stream

```mermaid
sequenceDiagram
    participant K as k6
    participant A as FastAPI
    participant P as PostgreSQL
    K->>A: POST chat/stream with JWT
    A->>A: Verify signature and expiry
    A->>P: Get user and exclude revoked token
    P-->>A: User
    A->>P: Release connection
    loop Three simulated chunks
        A-->>K: SSE token after 50 ms
    end
    A-->>K: SSE done
    K->>K: Validate body and record duration
```

## Run the benchmark

With Docker Compose v2, run these commands from the repository root. The fixture creates 200 synthetic users on an internal network. It requires no cloud credentials and publishes no host ports.

```sh
cd perf
docker compose up -d --build --wait
docker compose exec -T akki-perf-api python verify.py
docker compose run --rm k6
docker compose down -v
```

The benchmark uses a focused copy of the measured routes. The main application has separate dependencies and startup behavior. See the [benchmark guide](perf/README.md) for pass criteria, reproduction details and limitations.

## Run the application

Use Docker Compose v2. Copy [.env.example](.env.example) to `.env` locally. Set `JWT_SECRET`, `DB_PASSWORD` and `NEO4J_PASSWORD` to **three different random values**. Generate each with `python -c "import secrets; print(secrets.token_hex(32))"`. Keep them out of Git.

```sh
docker compose config -q
docker compose up -d --build db neo4j backend frontend
docker compose ps
```

Open [localhost](http://localhost) and check [API health](http://localhost:5000/api/health). Use `docker compose down` to stop the application while retaining its named data volumes. The initialization script enables pgvector on fresh PostgreSQL volumes. Existing databases may require migrations.

- **Model access.** Configure a Gemini key for default chat. The RAG router defaults to Gemini. Setting `RAG_PROVIDERS=bedrock,gemini,ollama` allows document excerpts to go to all three providers in order. Bedrock needs a model ID, region and AWS credentials in the runtime. Ollama needs a reachable host and installed models.
- **Optional services.** The graph crawler fetches external material. Start it separately with `docker compose up -d --build brain-crawler`. Read the [tool access guide](docs/agent-access.md) before starting the browser or execution workers.
- **Scope.** Keep this development configuration private. Use trusted projects and disposable data.

### Build and test the source

Use Node.js 22 and Python 3.12 in a virtual environment. The Studio build produces assets consumed by the main client. Build before running the backend tests so the static-route check can load the UI.

```sh
npm ci
npm --prefix studio ci
npm --prefix studio run build
npm --prefix studio test
npm run check
python -m pip install -r backend/requirements.txt -r backend/requirements-dev.txt
python -m spacy download en_core_web_sm
python -m pytest -q backend/tests
```

The [isolated k6 study](perf/README.md) runs independently of the application with its own Compose project and synthetic identities.
