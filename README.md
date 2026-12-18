# AKKI AI

AKKI AI helps you ask questions about documents, explore connections in a knowledge graph, and run multi-step workflows. Choose one of **eight workflow roles** to guide the model. FastAPI checks which of **four tools** that role can use before each call.

[Try an agent](#try-an-agent) · [Tool permissions](#tool-permissions) · [Architecture](#follow-a-request) · [Performance](#performance-study) · [Run locally](#run-the-application)

**Stack** · React · FastAPI · LangGraph · PostgreSQL with pgvector · Neo4j · Docker · k6

## Try an agent

After [starting AKKI](#run-the-application) and signing in, open **Agents** at `/agents`. Choose **Sigma**, select **Use example**, then **Run task**. The example asks Sigma to multiply 0.125 by 128. The expected answer is **16**.

Check **Tool activity** to see whether the model used the calculator or answered directly. Each recorded call shows its outcome and duration. The model needs a configured provider, even when the calculation itself runs locally.

### Chain two steps

Suppose a team has 12 review sessions of 45 minutes each. A saved workflow can turn those numbers into a schedule. AKKI runs the steps in order and replaces `{input}` with the previous answer.

| Step | Role | Prompt |
|---|---|---|
| 1 | Analyst | Use the calculator to multiply 12 by 45. Return the total in minutes. |
| 2 | Planner | Allocate {input} across three days. Give each day an equal number of 45-minute sessions. |

The first step should return 540 minutes. The second should schedule four sessions per day.

```mermaid
flowchart LR
    A[Select role] --> B[Model decides]
    B -->|Tool request| C{Role allowed and budget left?}
    C -->|Yes| D[Validate input and run tool]
    D -->|Observation| B
    C -->|No| E[Stop without executing]
    B -->|Answer| F[Return step output]
    F -->|Next saved step| A
```

## Tool permissions

The [role registry](backend/services/agent_tools.py) supplies the Agents page, model instructions and server-side permission checks. Each turn or workflow step allows up to **five tool attempts**.

| Role | My documents | Calculator | Text statistics | JSON structure |
|---|:---:|:---:|:---:|:---:|
| Planner | ✓ | ✓ | — | — |
| Defender | ✓ | — | — | ✓ |
| Analyst | ✓ | ✓ | — | ✓ |
| Researcher | ✓ | — | ✓ | — |
| Creator | ✓ | — | ✓ | — |
| Tutor | ✓ | ✓ | — | — |
| Coding assistant | ✓ | — | ✓ | ✓ |
| Sigma | ✓ | ✓ | — | — |

- **My documents** searches up to four passages using the signed-in user's identity. The model cannot choose another owner.
- **Calculator** adds, subtracts, multiplies or divides two decimal numbers.
- **Text statistics** counts characters, words and lines.
- **JSON structure** reports the top-level type, size and up to 24 field names and types.

**Streaming chat follows a separate path.** Its seven personas can shape the response, but they cannot call the workflow tools. The direct SHA-256 endpoint used in the benchmark is also separate. See the [access guide](docs/agent-access.md), [dispatcher tests](backend/tests/test_agent_access.py) and [chat API tests](backend/tests/test_python_ui.py).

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
    A --> L[Arithmetic, text and JSON tools]
```

| Explore the implementation | What to look for |
|---|---|
| [Client](client/src/App.jsx) · [Chat](client/src/components/chat/chat-interface.jsx) | Navigation, chat and interactive views |
| [FastAPI](backend/main.py) · [Authentication](backend/auth.py) | JWT verification, session ownership, streaming and tool access |
| [Retrieval](backend/services/rag_service.py) · [Router](backend/services/rag_router.py) | Embedding batches, grading, query rewriting and provider failover |
| [Graph reasoning](backend/services/brain_reasoning.py) · [Provenance](backend/services/brain_provenance.py) | How relationships are inferred and traced to sources |
| [Workflows](backend/services/workflow_service.py) · [Agent graph](backend/services/langgraph_agent_service.py) | Saved steps, bounded tool calls and owner checks |

## Performance study

The API completed **157.17 requests per second** in a 60-second [k6 run](perf/mixed-60-165.txt) split between authenticated SHA-256 requests and simulated streaming responses. This measures API overhead and delivery time. Live model inference and agent workflows were outside the test.

![AKKI measured 157.17 completed requests per second. SHA-256 p95 was 299.5 ms and simulated SSE completion p95 was 589.9 ms.](docs/benchmark.svg)

### What changed under load?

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
- **Optional services.** The graph crawler fetches external material. Start it separately with `docker compose up -d --build brain-crawler`. Read the [tool access guide](docs/agent-access.md) before starting the optional browser worker.
- **Scope.** Keep this development configuration private. Use trusted projects and disposable data.

### Build and test the source

Use Node.js 22 and Python 3.12 in a virtual environment. Build before running the backend tests so the static-route check can load the UI.

```sh
npm ci
npm run check
python -m pip install -r backend/requirements.txt -r backend/requirements-dev.txt
python -m spacy download en_core_web_sm
python -m pytest -q backend/tests
```

The [isolated k6 study](perf/README.md) runs independently of the application with its own Compose project and synthetic identities.
