# Phoenix AI

**Self-healing incident response that remembers: Phoenix detects a failure, finds the root cause, applies a safe fix and verifies it, and it gets faster every time the failure comes back.**

Production incidents are expensive, and most of the time to recover goes into diagnosis rather than the fix, often for a failure the team has already solved before. Phoenix watches your services, opens an incident the moment rules trip, and investigates it with an AI that sees redacted telemetry plus everything Phoenix learned from past incidents, kept in [Hindsight](https://github.com/vectorize-io/hindsight) memory. It then runs only server-approved recovery actions under a backend-enforced safety policy, and an incident counts as resolved only after an independent verification step passes.

---

## Key features

| Stage           | What Phoenix does                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Detect**      | HTTP probes and a push-ingest API feed a rule engine (error rate, latency, availability, repeated exceptions, anomalies) with fingerprinting, deduplication and cooldown. |
| **Investigate** | An AI agent builds a root-cause report: facts with evidence references, separate hypotheses, a confidence score and deploy correlation.                                   |
| **Recall**      | Every investigation queries the application's Hindsight bank for similar past incidents, labelled as successful fixes, failed fixes, rejected or escalated.               |
| **Heal**        | The AI may only pick an `actionId` from the server's allow-list. The backend decides whether it runs automatically, waits for human approval or is blocked.               |
| **Verify**      | A verification engine samples health over a stability window. Pass leads to `RESOLVED`; fail leads to `ESCALATED`. No other path can resolve an incident.                 |
| **Learn**       | The outcome is retained to memory (failures included), the per-service runbook is refreshed, and the learning curve shows confidence rising and MTTR falling.             |

Everything streams live to the UI over Socket.IO, and every event is saved before it is broadcast.

---

## How Phoenix uses Hindsight memory

Memory is part of every investigation, not an add-on.

**One bank per application.** Each service gets its own bank, `phoenix-app-<applicationId>` (`hindsightBankId` in `shared/src/constants/defaults.ts`), so one service's history never leaks into another's diagnosis.

### Retain: after every outcome

When an incident is resolved, escalated or rejected, `Orchestrator.learn()` (`backend/src/orchestrator/orchestrator.ts`) passes the outcome through `MemoryAgent.retainOutcome()` (`backend/src/agents/memoryAgent.ts`) to `MemoryEngine.retain()` (`backend/src/engines/memoryEngine.ts`).

- **What is stored:** problem, error signature, key log lines, root cause (plus any human correction), evidence summary, recovery action, approval decision, outcome, before/after verification metrics, resolution time and confidence.
- **Redaction first:** all of it is redacted before it leaves the backend.
- **Two copies:** it is mirrored to MongoDB, then retained to Hindsight with structured metadata and tags.

```ts
// backend/src/integrations/memory/hindsightStore.ts
async retain(input: RetainInput, content: string): Promise<void> {
  const bankId = await this.ensureBank(input);
  await this.call('retain', (signal) =>
    this.client.retain(bankId, content, {
      timestamp: input.occurredAt,
      context: `Phoenix incident ${input.incidentNumber}: ${input.category} ${input.outcome}`,
      metadata: buildRetainMetadata(input),
      documentId: input.incidentId,
      tags: buildRetainTags(input),
      async: true,
      signal,
    }),
  );
}
```

If Hindsight is unreachable, the retain is queued as a durable job and replayed (`MemoryEngine.replayRetain()`), so nothing learned offline is lost.

### Recall: on every new incident

`MemoryEngine.recall()` queries the bank with the category, error signature, key log lines and deploy context.

- **Labels:** each hit is labelled `SUCCESSFUL_FIX`, `FAILED_FIX`, `REJECTED`, `ESCALATED` or `CONTEXT`.
- **Ranking:** by similarity, outcome and recency.
- **What may influence a recommendation:** only a recalled fix that succeeded, has the same category, is currently allowed and whose preconditions hold (`markRecommendable`).
- **Failed fixes** are shown as negative evidence and never recommended.

### Reflect: the learned runbook

`MemoryEngine.learnedRunbook()` uses Hindsight's reflect to write a per-service runbook. It is refreshed after each retain and served at `GET /api/memory/runbook/:applicationId`.

### Memory ON vs OFF

Memory can be switched off globally (`PUT /api/ai/memory-mode`) or per investigation (`POST /api/ai/investigate/:incidentId` with `{ "memoryMode": "OFF" }`). `GET /api/ai/compare/:incidentId` returns both reports side by side.

| Same failed-deploy incident | Confidence | Memory used                                 |
| --------------------------- | ---------- | ------------------------------------------- |
| Memory **OFF**              | **0.62**   | none                                        |
| Memory **ON**               | **0.95**   | 2 successful rollbacks for the same failure |

The learning curve (`GET /api/memory/learning-curve/:incidentId`, built in `backend/src/orchestrator/memoryPort.ts`) charts confidence and time to resolve across every repeat of the same fingerprint.

**Labelled fallback.** Without a reachable Hindsight, recall runs cosine similarity over the MongoDB mirror (`backend/src/integrations/memory/localFallbackStore.ts`). Results are always labelled `local-fallback` in the API, UI and timeline.

---

## Architecture

```mermaid
flowchart LR
  UI["Frontend<br/>React 19 + Vite"] -->|REST + Socket.IO| API["Backend<br/>Express 5"]
  API --> DB[(MongoDB)]
  API --> HS[(Hindsight<br/>one bank per app)]
  API --> AI["AI provider<br/>Groq · Gemini · OpenAI · fallback"]
  API -->|HMAC-signed control API| DEMO["ShopNest<br/>demo service"]
  API -->|SSRF-guarded probes| DEMO
  AGENT[monitoring-agent] -->|ingest token| API

  subgraph Backend pipeline
    direction LR
    M[Monitor] --> D[Detect] --> I[Investigate] --> R[Recall] --> P[Policy] --> E[Execute] --> V[Verify] --> L[Learn]
  end
```

The pipeline is composed in `backend/src/orchestrator/runtime.ts` and driven by `backend/src/orchestrator/orchestrator.ts`. More diagrams (lifecycle state machine, demo sequence, data model) are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

**Tech stack**

- **Frontend:** React 19, Vite, TypeScript, Tailwind v4, TanStack Query, Socket.IO client, Recharts, Motion
- **Backend:** Node 22+, Express 5, Mongoose, Zod, Socket.IO, pino, prom-client
- **AI:** Groq (`openai/gpt-oss-120b`) primary; Gemini and OpenAI optional; deterministic fallback that runs fully offline
- **Memory:** Hindsight via `@vectorize-io/hindsight-client`, with a MongoDB mirror
- **Quality:** Vitest, Supertest, mongodb-memory-server, Playwright, ESLint, Prettier, gitleaks

---

## Safety and security

- **Allow-listed actions only.** The AI returns an `actionId` from the server's list (restart service, retry API, roll back deployment, restore configuration, restart worker, and others). It never produces commands; there is no `eval`, no `child_process` on dynamic input and no Docker socket.
- **Backend-enforced policy.** `backend/src/actions/safetyPolicy.ts` checks:
  - environment and confidence thresholds
  - preconditions
  - per-incident attempt caps
  - per-application cooldowns
  - execution locks and idempotency keys

  High-risk actions such as rollback always need DEVOPS or ADMIN approval.

- **Verification before resolve.** Only the verification engine can move an incident to `RESOLVED`. A fix that does not hold stays out of `RESOLVED` and escalates.
- **Envelope encryption.** Stored secrets use AES-256-GCM with per-secret data keys wrapped by a master key (`SecretVault`), and keys can be rotated. Secrets never appear in logs, AI prompts, API responses or the browser.
- **Redaction and prompt-injection defence.** Telemetry is redacted, suspicious lines are flagged, and everything sent to the AI is wrapped in `<untrusted_telemetry>` blocks.
- **Tamper-evident audit chain.** Approvals, executions and admin changes go to a hash-chained audit log that can be verified via `GET /api/audit/verify`.
- **Also:** HMAC-signed control API with replay protection, SSRF-guarded outbound requests, JWT auth with role-based access control, and rate limits.

Full threat model: [docs/SECURITY.md](docs/SECURITY.md).

---

## Quick start

**Prerequisites**

- Node.js 22 or newer
- MongoDB (a local standalone instance is fine) at `mongodb://127.0.0.1:27017`
- _Optional:_ a Hindsight server or Hindsight Cloud (`HINDSIGHT_URL`, `HINDSIGHT_API_KEY`). Without it, memory runs in labelled local-fallback mode.
- _Optional:_ `GROQ_API_KEY` for live AI. Without it, `AI_PROVIDER=fallback` runs fully offline.

**Setup**

```bash
npm install
node scripts/gen-local-env.mjs   # creates .env with fresh random secrets (never printed); .env.example documents every variable
# optional: add GROQ_API_KEY, HINDSIGHT_URL, HINDSIGHT_API_KEY to .env
npm run seed                     # demo users, 3 applications, 20 historical incidents
npm run dev                      # starts everything
```

| Service         | URL                       |
| --------------- | ------------------------- |
| Frontend        | http://localhost:5173     |
| Backend API     | http://localhost:4000/api |
| ShopNest (demo) | http://localhost:4100     |

Docker alternative: `docker compose up --build` starts MongoDB, Hindsight, ShopNest, the backend and the frontend.

Settings are validated at startup in `backend/src/config/env.ts`; see `.env.example` for every variable. To commit an env file safely, `npm run env:encrypt` encrypts it with dotenvx.

---

## Demo walkthrough

**Demo credentials (local development only):**

| Email                  | Role   |
| ---------------------- | ------ |
| `devops@phoenix.local` | DEVOPS |
| `admin@phoenix.local`  | ADMIN  |
| `viewer@phoenix.local` | VIEWER |

The password for all three is `Phoenix-Demo-2026!`. Override it with `SEED_PASSWORD`, which is required in production.

1. Open http://localhost:5173/login and sign in as `devops@phoenix.local`.
2. Open **Stage mode** from the left nav (http://localhost:5173/stage).
3. Set **Memory** to **OFF** and click **Run demo**.
   - ShopNest deploys a bad release and its database calls start timing out.
   - Within about 10 s an incident opens and the flight path advances.
   - It stops at approval for a rollback, at about 0.62 confidence.
   - Click **Approve**. Verification passes and the incident reaches **RESOLVED** about 25 s after the trigger.
4. Set **Memory** to **ON** and click **Run demo** again.
   - Phoenix recalls the earlier successful rollbacks, and confidence rises to about 0.95.
   - Click **Approve**; the incident reaches **RESOLVED**.
5. Click the incident to see its timeline, evidence board, the memories used and before/after metrics. Then open **AI memory** for the learned runbook and the learning curve.

Reset everything between runs:

```bash
npm run demo:reset
```

Headless rehearsal: `npm run demo:run -- --memory=OFF`, `-- --memory=ON` or `-- --stubborn`. With `--stubborn`, the fix fails verification and the incident ends `ESCALATED`.

---

## Testing

```bash
npm run typecheck && npm run lint && npm test && npm run build   # quality gate
npm run test:e2e                                                  # Playwright, resets the demo first
npm run secrets:check                                             # scans tracked files for plaintext secrets
```

- **Unit and integration tests** use Vitest and Supertest, with mongodb-memory-server in each workspace.
- **End-to-end tests** in `e2e/tests/` cover four flows:
  - the full demo path to `RESOLVED`
  - a repeat incident recalled from memory
  - Memory OFF vs ON confidence
  - a stubborn failure ending `ESCALATED`
- **CI** (`.github/workflows/ci.yml`) runs the gate, the secrets check, gitleaks and the end-to-end suite on Node 22.

Action cooldowns default to 5 s in demo and test mode (`COOLDOWN_SECONDS`), so repeat runs are quick.

---

## Project structure

```
shared/            Zod schemas, events, API routes, permissions: the single contract
backend/
  src/orchestrator/  pipeline composition, domain bus, lead routes
  src/engines/       monitoring, detection, root cause, memory, healing, verification, learning
  src/actions/       action registry, safety policy, approvals, executor
  src/integrations/  AI providers, Hindsight + local memory, embeddings, collectors
  src/security/      SecretVault, redaction, HMAC, SSRF guard, prompt guard
  scripts/           seed, demo:reset, demo:run
frontend/          React app: Stage mode, incidents, memory, self-healing, analytics, settings
demo-app/          ShopNest: fault-injectable demo service with a signed control API
monitoring-agent/  push-ingest agent
e2e/               Playwright end-to-end tests
docs/              architecture, API, security, demo script, decisions, limitations
```

---

## Limitations

- **Demo service only.** Recovery actions are implemented for the ShopNest demo service; there are no Kubernetes or cloud handlers yet.
- **Single instance.** Rate limiters and the HMAC nonce cache are held in memory, so scaling out needs shared stores.
- **Fallback memory is weaker.** It uses hashed n-gram embeddings, which are less accurate than a real embedding model.
- **No transactions.** Writes use atomic single-document operations, so a standalone MongoDB works.
- **Master key in an environment variable.** There is no cloud KMS integration yet.

Full list: [docs/LIMITATIONS.md](docs/LIMITATIONS.md).

## Future work

- Kubernetes and cloud action handlers, with their own RBAC
- PagerDuty and Slack integrations
- Multi-tenant organisations
- SLO and error-budget tracking
- Cloud KMS for the master key
- A Postman collection alongside [docs/API.md](docs/API.md)
