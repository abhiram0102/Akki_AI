# AKKI AI

AKKI AI is an assistant for working with documents, asking follow-up questions in a streaming chat, and turning findings into reports. This repository contains a React client, a TypeScript application server, and a Python API. The [performance study](perf/README.md) isolates two authenticated Python routes so you can test the API without paying for model calls.

[Explore the code](#follow-a-request) · [Read the experiment](perf/README.md) · [Inspect the raw results](perf/mixed-60-165.txt) · [Run it locally](#run-the-benchmark)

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

**Independent replay.** The [standalone Docker run](perf/replay-360.txt) completed 156.88 requests/s with zero failures or drops. Tool p95 was 763 ms and stream p95 was 1.06 s. The [experiment log](perf/README.md) also includes a replay that missed the no-drop target.

**How to read the result.** The last row combines two routes in equal proportions. Each request used a real JWT and PostgreSQL lookup. One route computed SHA-256. The other streamed three synthetic chunks, each delayed by 50 ms. The p95 is the time within which 95% of valid responses finished. The experiment excludes live inference, document retrieval and login. Only the API container had the 2-vCPU and 4-GiB limits. Results vary between runs.

## Follow a request

### Ask a document question

Suppose you upload a project report and ask, “Which milestone was delayed?” The TypeScript service splits the report into chunks and stores embeddings with them. It compares the question with stored vectors, ranks the passages by cosine similarity and uses selected passages to generate an answer. If embeddings are unavailable, it attempts keyword search.

```mermaid
flowchart LR
    A[React chat] --> B[Express routes]
    B --> C{Request}
    C -->|Upload| D[Split and embed]
    D --> E[(PostgreSQL)]
    C -->|Question| F[Rank passages]
    E --> F
    F --> G[Generate answer]
    G --> A
```

| Start here | What to look for |
|---|---|
| [Chat interface](client/src/components/chat/chat-interface.tsx) | How a user submits a message and sees the reply |
| [Server routes](server/routes.ts) | Streaming, upload and document query endpoints |
| [Retrieval service](server/services/rag.ts) | Chunking, similarity ranking, source selection and fallback |
| [Storage](server/storage.ts) · [Schema](shared/schema.ts) | How sessions, documents and chunks are represented |
| [Python API](backend/main.py) | The separate FastAPI implementation |
| [Performance code](perf/backend/main.py) | The optimized benchmark routes extracted from a newer development checkout |

The TypeScript retrieval path scores candidate vectors in application memory. Its query cost grows with the number of stored chunks. The current implementation reads a shared candidate set, so use synthetic or single-user data until document isolation has been verified.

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

## Working on the full application

The TypeScript development server uses [Neon over WebSockets](server/db.ts). Use an empty development database. Copy [.env.example](.env.example) to a local `.env`, set `DATABASE_URL` and a unique random `JWT_SECRET`, then configure the [model provider](server/services/ai.ts). Keep credentials out of Git.

With Node.js 22 and pnpm installed, run `pnpm install` from the root. Review [the schema](shared/schema.ts) before using `pnpm db:push` on your development database. Start the server and Vite client with `pnpm dev`. These steps are separate from the isolated performance test.
