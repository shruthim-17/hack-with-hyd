# Phoenix AI

Phoenix AI is an autonomous incident detection, root cause analysis and self-healing platform. It watches your applications, detects failures, investigates them with an AI that is constrained to a server-approved list of actions, heals the service under a backend-enforced safety policy, and only declares an incident resolved after an independent verification step passes. Every outcome, including failed fixes, is retained in [Hindsight](https://github.com/vectorize-io/hindsight) memory so the next investigation starts smarter.

## The problem

Downtime is expensive, on-call engineers are worn down by repetitive pages, and mean time to recovery (MTTR) is dominated by diagnosis, not by the fix itself. The same failure often recurs, yet its previous resolution lives in someone's head or a stale ticket.

## The solution

1. **Monitor and detect.** Pull probes plus a push-ingest path feed a rule-based detection engine with fingerprinting, dedup and cooldown.
2. **Investigate.** An AI agent builds a root cause report (facts vs. hypotheses, confidence) from redacted telemetry plus recalled memory.
3. **Heal under policy.** The AI can only pick an `actionId` from the server's allowed list. The backend decides if it runs automatically, needs approval, or is blocked.
4. **Verify.** An independent verification engine runs a stability window. An incident becomes `RESOLVED` only through it, otherwise it escalates.
5. **Learn.** The outcome is retained to a per-application Hindsight bank (successes and failures).

## Architecture

```mermaid
flowchart LR
  UI[Frontend React + Vite] -->|REST + Socket.IO| API[Backend Express]
  API --> DB[(MongoDB)]
  API --> AI[AI provider<br/>Groq / Gemini / OpenAI / fallback]
  API --> HS[(Hindsight memory)]
  API -->|HMAC-signed control API| DEMO[ShopNest demo app]
  API -->|SSRF-guarded probes| DEMO
  AGENT[monitoring-agent] -->|ingest token| API
```

Workspaces (npm workspaces): `shared/` (Zod schemas, events, permissions: the single contract), `backend/`, `frontend/`, `demo-app/` (ShopNest, a fault-injectable target), `monitoring-agent/`. More diagrams are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

Stack: Node 22+, TypeScript, Express 5, Mongoose, Zod, Socket.IO, React 19, Vite, Tailwind v4, TanStack Query, Vitest, Supertest, Playwright.

## Quick start (local)

Prerequisites: Node 22 or newer, a MongoDB instance (standalone is fine) at `mongodb://127.0.0.1:27017`.

```bash
npm install
node scripts/gen-local-env.mjs   # writes a git-ignored .env with fresh random secrets
npm run seed                     # users, applications, historical incidents
npm run dev                      # shared + backend (4000) + frontend (5173) + demo app (4100)
```

`gen-local-env.mjs` never prints secret values and refuses to overwrite an existing `.env`. It defaults to `AI_PROVIDER=fallback`, so the whole stack runs offline.

## Quick start (Docker)

```bash
node scripts/gen-local-env.mjs   # or export the variables below yourself
docker compose up --build
```

Compose starts MongoDB (single-node replica set), Hindsight, the ShopNest demo app, the backend (port 4000) and the frontend (port 5173). `JWT_SECRET`, `JWT_REFRESH_SECRET`, `PHOENIX_MASTER_KEY` and `DEMO_APP_CONTROL_KEY` are required and are read from the environment at runtime. Dockerfiles never copy `.env` or bake secrets into images.

## Local seed users

`npm run seed` creates three users (local development only):

| Email                  | Role   |
| ---------------------- | ------ |
| `admin@phoenix.local`  | ADMIN  |
| `devops@phoenix.local` | DEVOPS |
| `viewer@phoenix.local` | VIEWER |

The local-only password is `Phoenix-Demo-2026!`. Override it with `SEED_PASSWORD`. In `NODE_ENV=production`, `SEED_PASSWORD` is required and the seed refuses to run without it (`backend/scripts/seed/seed.ts`).

## Environment and encrypted env

Settings are validated at boot in `backend/src/config/env.ts`. Key variables: `MONGODB_URI`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `PHOENIX_MASTER_KEY` (32-byte base64 KEK), `PHOENIX_MASTER_KEY_ID`, `AI_PROVIDER`, `GROQ_API_KEY`, `HINDSIGHT_URL`, `HINDSIGHT_API_KEY`, `DEMO_APP_URL`, `DEMO_APP_CONTROL_KEY`, `MONITOR_ALLOWED_HOSTS`, `VERIFY_WINDOW_SECONDS`. See `.env.example`.

To keep an env file in git safely, encrypt it with [dotenvx](https://dotenvx.com): `npm run env:encrypt` encrypts `.env` in place and writes the private key to `.env.keys`. Commit the encrypted `.env`, never `.env.keys`; supply the key to the runtime via `DOTENV_PRIVATE_KEY`. `npm run secrets:check` scans git-tracked files for plaintext secret patterns.

Third-party API keys can also be stored through the app in the SecretVault (AES-256-GCM envelope encryption); see [docs/SECURITY.md](docs/SECURITY.md).

## AI providers

| `AI_PROVIDER` | Behaviour                                                                |
| ------------- | ------------------------------------------------------------------------ |
| `groq`        | Primary. Model `openai/gpt-oss-120b` via the OpenAI-compatible Groq API. |
| `gemini`      | Optional (`GEMINI_API_KEY`).                                             |
| `openai`      | Optional (`OPENAI_API_KEY`).                                             |
| `fallback`    | Deterministic rules engine. No network needed; runs fully offline.       |

`GET /api/health` reports `aiMode` (`LIVE` or `FALLBACK`) and `memoryBackend`. In every mode the model only chooses an `actionId` from the server's allowed list; the backend enforces all policy.

## Scripts

| Command                                                  | What it does                                                                                                                              |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run seed`                                           | Seeds users, applications and historical incidents (`backend/scripts/seed.ts`).                                                           |
| `npm run demo:reset`                                     | Reseeds Phoenix and resets ShopNest faults via the signed control API.                                                                    |
| `npm run demo:run [-- --memory=OFF\|ON] [-- --stubborn]` | Headless run of the demo: login, trigger a failed deploy, approve, wait for RESOLVED. `--stubborn` makes the first fix fail verification. |
| `npm run test:e2e`                                       | Resets the demo, then runs Playwright specs in `e2e/tests/`.                                                                              |
| `npm run secrets:check`                                  | Fails if a plaintext secret pattern is found in tracked files.                                                                            |
| `npm run typecheck`, `lint`, `test`, `build`             | Quality gates across all workspaces.                                                                                                      |

## How Phoenix uses Hindsight memory

Memory is a required, first-class part of every investigation.

- **One bank per application.** Bank id is `phoenix-app-<applicationId>` (`bankPrefix` in `shared/src/constants/defaults.ts`; `hindsightBankId` and `ensureBank` in `backend/src/integrations/memory/hindsightStore.ts`). One service's history never leaks into another's.
- **RETAIN** on every resolved, escalated or rejected outcome. `Orchestrator.learn()` in `backend/src/orchestrator/orchestrator.ts` builds a `RetainInput` and calls `MemoryAgent.retainOutcome()` (`backend/src/agents/memoryAgent.ts`) which calls `MemoryEngine.retain()` (`backend/src/engines/memoryEngine.ts`). Content is redacted, mirrored to the Mongo `IncidentMemory` collection, then retained to Hindsight with structured metadata (incident, fingerprint, category, `actionId`, outcome, confidence, resolution time).
- **RECALL** on every investigation. `buildRecallQuery` composes category, error signature, key log lines, metric pattern and deploy context. Each hit is labelled `SUCCESSFUL_FIX`, `FAILED_FIX`, `REJECTED`, `ESCALATED` or `CONTEXT`. Ranking is `0.6 similarity + 0.25 outcome + 0.15 recency`. `markRecommendable` allows a recalled fix to influence the recommendation only if it was successful, is the same category, is currently allowed and its preconditions hold. A `FAILED_FIX` is shown as negative evidence and is never recommended.
- **REFLECT** produces the per-service learned runbook (`MemoryEngine.learnedRunbook()`, refreshed after each retain, exposed at `GET /api/memory/runbook/:applicationId`).
- **Memory ON/OFF toggle.** `PUT /api/ai/memory-mode` sets the global mode; `POST /api/ai/investigate/:incidentId` accepts a per-request `memoryMode`; `GET /api/ai/compare/:incidentId` returns the OFF and ON reports side by side.
- **Learning curve.** `GET /api/memory/learning-curve/:incidentId` (`createMemoryPort` in `backend/src/orchestrator/memoryPort.ts`) charts confidence and resolution time across incidents with the same fingerprint.
- **Labelled local fallback.** If Hindsight is unreachable (8 s timeout, circuit breaker opens after 3 failures, 30 s cooldown), `LocalFallbackMemoryStore` (`backend/src/integrations/memory/localFallbackStore.ts`) runs cosine similarity over the Mongo mirror. Every such match is labelled `local-fallback` and the timeline says so.
- **Retain-replay job.** A retain that fails is queued as a durable job; the worker in `backend/src/orchestrator/runtime.ts` calls `MemoryEngine.replayRetain()` until Hindsight accepts it, so nothing learned offline is lost.

Verified demo result: with Memory OFF the investigation reported confidence 0.62; with Memory ON it recalled the prior resolved incident and reported 0.95. The trigger to RESOLVED path took about 25 seconds.

## Simulation

ShopNest (`demo-app/`) exposes a storefront API and an HMAC-signed `/control/*` API. `POST /api/simulation/trigger` accepts one of eight scenarios: `SERVER_UNAVAILABLE`, `HTTP_500`, `SLOW_API`, `HIGH_CPU`, `HIGH_MEMORY`, `DB_TIMEOUT`, `INVALID_CONFIG`, `FAILED_DEPLOYMENT`, plus `stubborn` and `intensity`. See [docs/DEMO.md](docs/DEMO.md).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): system, lifecycle, sequence and ER diagrams
- [docs/API.md](docs/API.md): every HTTP route with permission and body
- [docs/SECURITY.md](docs/SECURITY.md): threat model and controls
- [docs/DEMO.md](docs/DEMO.md): stage script
- [docs/DECISIONS.md](docs/DECISIONS.md), [docs/LIMITATIONS.md](docs/LIMITATIONS.md)

## Security at a glance

Secrets in an AES-256-GCM envelope vault; telemetry redacted and wrapped in `<untrusted_telemetry>`; prompt-injection guard; HMAC-signed control API with replay protection; SSRF-guarded outbound requests; server-side RBAC; hash-chained tamper-evident audit log; rate limits; the AI picks only allowed action ids; incidents resolve only via verification.

## Limitations and future work

Current gaps are listed in [docs/LIMITATIONS.md](docs/LIMITATIONS.md). Future work: Kubernetes action handlers with RBAC, PagerDuty and Slack integrations, multi-tenant organisations, SLO and error-budget tracking, cloud KMS for the KEK.
