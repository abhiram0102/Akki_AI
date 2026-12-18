# How AKKI handled 150 requests per second

[Back to the repository](../README.md) · [Load script](load.js) · [Measured routes](backend/main.py) · [JWT checks](backend/auth.py) · [Raw k6 output](mixed-60-165.txt)

**Question.** Can the API complete 150 authenticated requests per second while keeping 95% of hash requests below 800 ms and 95% of short streams below 1.2 s?

![Original 165 arrival/s experiment](../docs/benchmark.svg)

## Reproduce the experiment

Run from this directory with Docker Compose v2. The first build needs network access to fetch images and Python packages. The running services share an internal network. All users, signing keys and database records are disposable.

```sh
docker compose up -d --build --wait
docker compose exec -T akki-perf-api python verify.py
docker compose run --rm k6
docker compose down -v
```

Run the final command even if a threshold fails. It removes this Compose project's test containers and token volume. For another run, start with a fresh fixture to reset rate limits. To repeat the 150 arrivals/s schedule, replace the third command with `docker compose run --rm -e RATE=150 k6`. The completed-throughput threshold remains 150/s, which leaves no margin for startup or draining.

## What runs where

```mermaid
flowchart TD
    K[k6 constant arrival rate] -->|165 requests per second| A
    subgraph API[API container • 2 vCPU • 4 GiB]
      A[Two Uvicorn workers] --> B[Verify JWT]
      B --> C[Load identity and check revocation]
      C --> D{Alternate requests}
      D --> E[Hash text and return JSON]
      D --> F[Release DB connection]
      F --> G[Three SSE tokens and done]
    end
    C <-->|One query| P[(Separate PostgreSQL container)]
```

The original experiment ran against a development checkout with startup jobs disabled. This directory extracts its two request paths, middleware, authentication and relevant tables. The [fixture](fixture.py) replaces the model and creates 200 accounts. The [verification script](verify.py) checks rejection of invalid and revoked tokens, database role enforcement, response headers and the disabled-tool path. The replay validates all three SSE chunks and the final event. The original test checked the first token, completion and absence of an error event.

## Reading the output

- **Offered load** is the rate at which k6 schedules work. Each iteration issues one request. A dropped iteration never reached the API.
- **Completed throughput** is the HTTP count divided by k6's reported elapsed time. In the original higher-load run, 9,901 requests over about 63 seconds yielded 157.17/s. Dividing by the 60-second scheduling window would overstate throughput.
- **Latency** is k6 HTTP duration for valid responses, through the final byte. This excludes connection setup. A stream includes all three 50 ms waits. Time to first token was not measured.
- **Pass criteria** require zero dropped iterations, zero invalid responses, at least the scheduled number of valid responses, at least 150 completed requests/s and both p95 targets. A fast error cannot count as a successful sample.

## What the runs tell us

| Change | Evidence | Interpretation |
|---|---|---|
| [Initial run](baseline.txt) | 425 failures, 3,193 drops | The API hit its CPU limit with 25 idle database transactions observed. |
| [One auth query, early session release, direct ASGI headers](optimized-first.txt) | 0 errors, 12 drops | Both p95 limits passed. The changes were tested together, so their individual effects are unknown. |
| [Preallocate 180 instead of 60 virtual users](mixed-60.txt) | 9,001 valid, 0 drops | The generator could schedule the full workload. Overall throughput was 142.90/s. |
| [Increase arrivals to 165/s](mixed-60-165.txt) | 9,901 valid, 0 drops | Warm workers passed the additional completed-rate threshold. This is one observation, not a capacity ceiling. |
| [Standalone replay with 180 virtual users](replay.txt) | 156.12/s, 57 drops | Both p95 limits passed. The run failed the no-drop and valid-count checks. |
| [Standalone replay with 360 virtual users](replay-360.txt) | 156.88/s, 0 drops | All thresholds passed. Tool p95 was 762.93 ms and stream p95 was 1.06 s. This is the current Compose configuration. |

## Limits of the result

The database and load generator have separate resources. The request mix is approximately 50/50. Each virtual user is a k6 worker, independent of the 200 database identities. bcrypt is used during setup only. A load test of live model inference, long streams, logins, RAG, multi-tenant access or heavier tools would answer different questions. Do not use this fixture as a deployed service.
