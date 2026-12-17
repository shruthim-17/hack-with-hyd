# PHOENIX AI: MASTER BUILD PROMPT (v2)
### Autonomous incident detection, root cause analysis and self-healing platform
### Built for **Hack Hyderabad**

> **How to use this file (Claude Code, fast mode):**
> 1. Open a terminal in the `Phoenix Ai` folder and run `claude`.
> 2. Say: **"Read PHOENIX_AI_MASTER_PROMPT.md and CLAUDE.md, then execute Section 22 (Parallel Build Plan) starting with Wave 0. Use parallel subagents."**
> 3. Ready-made subagent definitions are in `claude-setup/agents/`. Claude Code copies them into `.claude/agents/` in Wave 0 so it can run several builders at the same time.
>
> Sections marked **MUST** are required for the definition of done; **STRETCH** only after the demo path works. **Time is short: the demo path (Section 0.2) beats completeness.**

---

## 0. ROLE, MISSION AND OPERATING RULES

You are a senior team in one person: software architect, AI engineer, SRE/DevOps engineer, application-security engineer and product designer.

**Mission:** design, build, test and document **Phoenix AI**, a fully working, end-to-end platform that:

> detects a real (simulated) failure → understands its root cause → remembers past incidents → runs a safe, allow-listed recovery → independently verifies the result → learns from the outcome.

It must work live, on stage, in **2–3 minutes**, in front of Hack Hyderabad judges, **with no paid services and no internet** (fallback mode), and look like a product, not a template.

### 0.1 Non-negotiable rules
1. **Inspect before you write.** List the workspace first. If code exists, keep and integrate what is useful. Never duplicate files or features.
2. **No fakes.** No static mock metrics, no prewritten "successful incident", no buttons that do nothing, no hard-coded dashboard numbers. Everything the UI shows comes from the backend API or a Socket.IO event.
3. **Never resolve without verification.** An action "succeeding" is not recovery. Only the verification engine can move an incident to `RESOLVED`.
4. **The AI never executes anything.** The AI may only pick an `actionId` from a server-supplied enum. The backend enforces every permission, policy and precondition on its own, without trusting the AI or the frontend.
5. **Secrets are always encrypted** (Section 4). No plaintext secret in git, logs, AI prompts, API responses, error messages, Docker images or the browser.
6. **Treat all telemetry as hostile input.** Logs, metrics, headers and deployment notes from monitored apps are untrusted. They can contain prompt-injection attempts.
7. **Works offline.** With no API keys and no internet, the full lifecycle still runs using the deterministic fallback engine, and the UI clearly shows `FALLBACK MODE`.
8. **Wave discipline (parallel).** Work in the waves of Section 22. Inside a wave, launch the listed subagents **in parallel, in a single message**. At the end of each wave, the lead agent runs the **gate** (install, typecheck, lint, tests, build, smoke run), fixes every error, then gives a 5-line report: files changed, what works, what's next. Never start the next wave on a red gate. Never stop after building only the frontend.
9. **Blockers:** if something fails, investigate and fix it. If an external service is truly unavailable, build a working local alternative and record the limitation in `docs/LIMITATIONS.md`. Never silently skip a feature.
10. **Honesty in the product:** never claim the LLM was "retrained". Learning happens through persistent memory, retrieval, feedback and better decision context.

### 0.2 Speed rules (time is very limited)
1. **Demo path first.** The first thing that must work end to end is the **"Database failure after deploy" scenario** (Section 26): ShopNest healthy → fault → detect → incident → investigate (fallback AI is fine) → memory match → approval → rollback → verify → RESOLVED → repeat shows memory. Everything else is breadth added afterwards.
2. **Contracts before code.** Shared Zod schemas, event names and API types are written once in Wave 0. Parallel agents code against them and never invent their own shapes.
3. **Strict file ownership.** Each subagent writes only inside the folders it owns (Section 22.2). Shared files (`shared/`, root `package.json`, `docker-compose.yml`) are changed only by the lead. Subagents that need a contract change report it instead of editing.
4. **Install once.** The lead installs all dependencies in Wave 0. Subagents ask the lead (in their final report) for anything missing instead of running `npm install` in parallel, which corrupts lockfiles.
5. **Fallback first, providers second.** Build and test the deterministic AI engine and hashed embeddings first. Gemini/OpenAI are thin adapters added after the demo path works.
6. **Don't gold-plate early.** Ugly but working beats beautiful but disconnected. Polish happens in Wave 3.
7. **Keep context small.** Subagents return short summaries (≤ 15 lines: files, status, open issues), not file dumps. The lead uses `/compact` between waves if the context gets large.
8. **Cut list (drop in this order if time runs out):** Memory Constellation → webhook/email → OpenAI adapter → PDF export (keep CSV) → key-rotation UI (keep script) → OTel exporter (keep `/metrics`) → extra 3 simulation scenarios (keep DB timeout, HTTP 500, unavailable, slow API, failed deploy). **Never cut:** verification-before-resolve, safety policy, approvals, encrypted secrets, memory reuse, real-time updates.

---

## 1. PRODUCT OVERVIEW

Phoenix AI behaves like a tireless on-call SRE. It must:

1. Monitor connected applications and services.
2. Detect failures and abnormal behaviour.
3. Collect and analyse logs and system metrics.
4. Identify the probable root cause with AI, separating facts from hypotheses.
5. Create and manage incidents automatically (Incident Response is **built in**, not a separate app).
6. Retrieve similar incidents from persistent memory.
7. Recommend corrective actions.
8. Run predefined, allow-listed safe recovery actions on its own.
9. Ask for human approval for sensitive operations.
10. Verify recovery independently.
11. Learn from successful **and** failed recovery attempts.
12. Keep a complete, tamper-evident incident history and audit trail.

**Lifecycle (the spine of the whole app):**

```
MONITOR → DETECT → INVESTIGATE → IDENTIFY ROOT CAUSE → RETRIEVE MEMORY → CREATE INCIDENT
        → RECOMMEND FIX → POLICY / APPROVAL CHECK → EXECUTE RECOVERY → VERIFY → LEARN
```

Every stage emits a typed domain event (persisted, then broadcast over Socket.IO). The UI's signature component (the **Flight Path**, Section 15) visualises these stages lighting up live.

---

## 2. TECHNOLOGY STACK

Use this stack unless a compatibility issue forces a change. If so, justify it in `docs/DECISIONS.md` (ADR style).

### Frontend (MUST)
- React 19 + **Vite** + **TypeScript (strict)**
- **Tailwind CSS v4** with a custom token theme (Section 15). **shadcn/ui** for accessible primitives only. It must be fully re-themed and never look like stock shadcn.
- Lucide React icons
- **Recharts** for charts
- **Axios** (single configured instance with interceptors) wrapped by **TanStack Query** for caching, retries and invalidation
- **Socket.IO client** for real-time updates (socket events update the TanStack Query cache, so there is no polling)
- **React Router**
- **Motion** (`motion/react`) for animation, **cmdk** for the command palette, **sonner** for toasts. These three are justified UI dependencies; avoid adding others without reason.

### Backend (MUST)
- Node.js 22 LTS + **Express** + **TypeScript (strict)**
- **MongoDB** + **Mongoose**
- **Socket.IO** (JWT-authenticated handshake, room per role and per incident)
- **JWT** auth (short-lived access token plus rotating refresh token in an httpOnly cookie)
- **Zod** for every request body, query, param, env variable, socket payload and AI response
- `helmet`, `cors` (explicit origin allowlist), `express-rate-limit`, `pino` (with redaction), `prom-client`
- Background jobs: a **Mongo-backed durable job queue** (a `jobs` collection with leases/locks, or `agenda`). No Redis dependency is required.

### AI (MUST)
- A provider abstraction: `AIProvider` interface with **`GroqProvider` (primary**, OpenAI-compatible API at `https://api.groq.com/openai/v1` via the `openai` SDK, model `openai/gpt-oss-120b`, alternate `qwen/qwen3-32b`, key `GROQ_API_KEY`), `GeminiProvider` (optional), `OpenAIProvider` (optional) and **`DeterministicProvider`** (rule-based fallback, always available).
- Tool/function-calling and JSON-mode errors from Groq (malformed arguments, `tool_use_failed`, schema mismatch) go through the same Zod validation → one repair retry → deterministic fallback path.
- Structured JSON output only, validated by Zod. One automatic repair retry; if that fails, fall back to the deterministic engine and mark the result `source: "fallback"`.
- An embedding abstraction: provider embeddings → optional local model (`@xenova/transformers` all-MiniLM, if it installs) → **deterministic hashed n-gram / TF-IDF vector** fallback. The fallback must work offline.

### Memory (MUST, required technology)
- **Hindsight** (`@vectorize-io/hindsight-client`) is the incident memory: one memory bank per monitored application, **retain / recall / reflect** (Section 10). Self-hosted in Docker Compose (`ghcr.io/vectorize-io/hindsight`, API on 8888) or Hindsight Cloud (`HINDSIGHT_URL` + `HINDSIGHT_API_KEY`, sent as a Bearer token).
- MongoDB stays the system of record for users, incidents, metrics, logs, audit, and keeps a mirror of each retained memory (`IncidentMemory`) for statistics.
- A local cosine-similarity search over that mirror is used **only** as a clearly labelled `LOCAL FALLBACK` when Hindsight is unreachable.
- Memory must survive restarts.

### Monitoring (MUST)
- A custom **monitoring agent** (`monitoring-agent/`) plus server-side HTTP probing.
- **OpenTelemetry**-instrumented demo app (traces and metrics; OTLP exporter optional via env).
- A **Prometheus-compatible** `/metrics` endpoint on the backend and the demo app (`prom-client`).
- Structured JSON logs and health checks.

### Dev / deploy (MUST)
- Git and GitHub, **npm workspaces** monorepo
- Docker + **Docker Compose** (Mongo as a single-node replica set so transactions work)
- Postman collection exported to `docs/api/phoenix.postman_collection.json`
- Testing: **Vitest**, **Supertest**, **mongodb-memory-server**, **Playwright** (E2E)
- ESLint + Prettier, **husky** + **lint-staged**, **gitleaks** pre-commit and CI secret scan
- GitHub Actions CI: install → typecheck → lint → unit/integration tests → build → gitleaks

---

## 3. ARCHITECTURE

### 3.1 Monorepo layout

```
phoenix-ai/
  package.json                # npm workspaces root + scripts (dev, build, test, seed, demo:reset)
  docker-compose.yml
  .env.example                # names and docs only, never values
  .env.encrypted              # (optional) dotenvx-encrypted env, safe to commit
  .gitignore                  # MUST include .env, .env.keys, *.pem, secrets/
  .gitleaks.toml
  README.md
  DESIGN.md                   # the design system (Section 15)

  shared/                     # @phoenix/shared: types, Zod schemas, event names, enums
    src/{schemas,types,events,constants}/

  backend/
    src/
      config/                 # env loading + Zod env schema + secret bootstrap
      security/               # crypto (envelope encryption), redaction, ssrf guard, prompt-guard
      models/
      controllers/            # thin: validate → call service → respond
      routes/
      middleware/             # auth, rbac, validate, rateLimit, errorHandler, requestId, audit
      services/               # business logic per domain
      agents/
        monitoringAgent.ts  detectionAgent.ts  investigationAgent.ts  incidentAgent.ts
        memoryAgent.ts      healingAgent.ts    verificationAgent.ts
      engines/
        monitoringEngine.ts  detectionEngine.ts  rootCauseEngine.ts  incidentResponseEngine.ts
        memoryEngine.ts      selfHealingEngine.ts  verificationEngine.ts  learningEngine.ts
      orchestrator/           # the lifecycle state machine; agents talk through domain events
      integrations/
        ai/                   # providers, prompts, output schemas, deterministic engine
        embeddings/
        monitoring/           # http prober, otel, prometheus
        notifications/        # in-app (socket) + optional email
      actions/
        actionRegistry.ts  actionExecutor.ts  safetyPolicy.ts  handlers/
      jobs/                   # durable queue, workers, retention job
      sockets/
      utils/  types/
      app.ts  server.ts
    tests/{unit,integration,e2e}/

  frontend/
    src/
      app/                    # providers, router, query client, socket provider
      design/                 # tokens.css, motion presets, chart theme
      components/
        layout/ dashboard/ monitoring/ incidents/ investigation/ memory/
        healing/ analytics/ simulation/ common/ flightpath/
      pages/
        Login.tsx Register.tsx Overview.tsx Monitoring.tsx Incidents.tsx IncidentDetails.tsx
        AIInvestigation.tsx Memory.tsx SelfHealing.tsx Analytics.tsx Settings.tsx
        StageMode.tsx         # presenter view for the live demo
      hooks/ services/ context/ stores/ types/ utils/ assets/

  demo-app/                   # "ShopNest" demo e-commerce service (Section 17)
  monitoring-agent/           # standalone agent that ships metrics + logs to Phoenix
  docker/                     # Dockerfiles, mongo replica-set init
  docs/                       # architecture, ADRs, diagrams (Mermaid), API docs, limitations
  scripts/                    # seed, reset, encrypt-env, rotate-keys, demo runner
```

### 3.2 Architectural principles
- **Event-driven core:** engines communicate through a typed internal event bus (`shared/events`). Each event is persisted to `IncidentTimeline`/`AuditLog` **before** it is broadcast.
- **Lifecycle state machine:** incident status changes go only through `incidentResponseEngine.transition(from, to, reason)`, which rejects illegal transitions (for example `DETECTED → RESOLVED`).
- **Thin controllers, fat services.** No business logic in routes or controllers. AI logic is kept separate from business logic.
- **Idempotency:** every job and action execution has an idempotency key, so duplicate events never cause duplicate incidents or actions.
- Each engine is unit-testable with injected dependencies (clock, AI provider, HTTP client, repo).

---

## 4. SECRETS & ENCRYPTION (MUST, a headline feature)

Present this to judges as **"Zero plaintext secrets."** Implement all layers.

### 4.1 Secrets at rest in the repo: encrypted env files
- Use **dotenvx** (`@dotenvx/dotenvx`) so the committed env file holds only **encrypted values** (ECIES/secp256k1 public-key encryption). The private decryption key lives in `.env.keys` or the `DOTENV_PRIVATE_KEY` env var, both **git-ignored and never committed**.
- `.env.example` documents every variable name and purpose, with **no values**.
- `scripts/encrypt-env.ts` encrypts a local `.env`, and `npm run secrets:check` fails if any plaintext secret-like value is found in tracked files.
- Alternative (document only): SOPS + age.

### 4.2 Secrets at rest in the database: envelope encryption
Some secrets are entered at runtime through Settings: AI provider keys (Groq, Gemini, OpenAI), the Hindsight API key, monitored-app auth headers or tokens, demo-app control key, SMTP password, webhook tokens. Store them like this:
- **AES-256-GCM** with a fresh random 96-bit IV per encryption and an auth tag. Use Node `crypto` only and never write your own cipher.
- **Envelope model:** each secret gets its own random Data Encryption Key (DEK). The DEK is encrypted (wrapped) with the **master Key Encryption Key (KEK)** from `PHOENIX_MASTER_KEY` (32 bytes, base64), loaded through dotenvx.
- Stored shape: `{ v: 1, kid: "kek-2026-12", alg: "AES-256-GCM", iv, tag, ct, wrappedDek }`. **Associated data (AAD)** = `collection:docId:field`, so ciphertext cannot be swapped between records.
- **Key rotation:** `scripts/rotate-keys.ts` re-wraps all DEKs under a new KEK (`kid` versioning, old KEK accepted for decryption until rotation completes). It is audited.
- A `SecretVault` service is the **only** code allowed to decrypt. It decrypts just in time, in memory, and never caches plaintext beyond the request.
- A Mongoose plugin `encryptedField()` encrypts transparently on save and **never** includes plaintext in `toJSON()`.
- The API returns only masked values (`sk-…a9F2`) plus `configured: true/false` and `lastRotatedAt`. **Decrypted secrets never reach the browser.**
- Optional: MongoDB Client-Side Field Level Encryption / Queryable Encryption when using Atlas (document as an upgrade path).

### 4.3 Secrets in transit and in use
- HTTPS in deployment (document a reverse-proxy option). Secure, httpOnly, SameSite=strict cookies for refresh tokens.
- **Passwords:** bcrypt, cost ≥ 12, never logged, never returned.
- **Refresh tokens:** stored as SHA-256 hashes, rotated on every use, with reuse detection (reusing an old token revokes the whole token family).
- **JWT:** HS256 with a ≥ 256-bit secret from the encrypted env, 15-minute access tokens, `iss`/`aud`/`exp` validated.
- **Demo-app control channel:** recovery actions call the demo app's control API signed with **HMAC-SHA256** (timestamp + nonce, 30-second replay window). The HMAC key is a vault secret.
- **Docker:** pass secrets with Compose `secrets:` or runtime env. Never `COPY .env` and never bake secrets into images.

### 4.4 Secret leakage prevention
- `pino` redaction paths (`req.headers.authorization`, `cookie`, `*.password`, `*.apiKey`, `*.token`, …).
- **`redact()` scrubber** applied to (a) all logs ingested from monitored apps **before** they are stored, (b) every AI prompt, and (c) every error response. It detects API keys (AWS, GCP, OpenAI, Gemini, GitHub, Stripe patterns), JWTs, PEM blocks, connection strings with credentials, bearer tokens, emails/phones (PII), and high-entropy strings. Replace them with `[REDACTED:type]`.
- Error handler returns `{ code, message, requestId }`. No stack traces or internals in production.
- Tests prove that a planted fake key in a log line never appears in the DB, the AI prompt, API responses or the UI.

### 4.5 UI: Security Center (in Settings)
Show encryption status per secret (masked, key id, last rotated), whether the master key is loaded, whether fallback mode is on, a redaction counter ("312 secrets scrubbed from telemetry this week"), and a "Rotate key" admin action. This is a strong demo moment.

---

## 5. MODULE 1: AUTHENTICATION & RBAC (MUST)

Features: registration, login, logout (revokes refresh token), `GET /me` profile, protected routes (frontend guard + backend middleware), role-based access control. Account lockout after 5 failed logins (15 minutes) and rate-limited auth routes.

| Capability | Admin | DevOps Engineer | Viewer |
|---|---|---|---|
| Manage users | ✅ | – | – |
| Connect / edit / delete applications | ✅ | – | – |
| Configure monitoring thresholds & safety policy | ✅ | – | – |
| View incidents, dashboards, reports | ✅ | ✅ | ✅ (read-only) |
| Investigate / re-run AI investigation | ✅ | ✅ | – |
| Approve/reject recovery actions | ✅ all | ✅ only actions whose `requiredRole ≤ DEVOPS` | – |
| View historical memory | ✅ | ✅ | ✅ |
| Correct root cause / give feedback | ✅ | ✅ | – |
| Trigger simulations / demo reset | ✅ | ✅ | – |
| Manage secrets & rotate keys | ✅ | – | – |

Permissions are defined once in `shared/constants/permissions.ts` and enforced by backend middleware. The frontend only hides controls; it never grants access. New self-registered users default to **Viewer**.

---

## 6. MODULE 2: MONITORING ENGINE (MUST)

Monitor: app health, HTTP endpoints, response time, HTTP errors, CPU (where supported), memory, log collection, availability, and abnormal behaviour.

**Register applications from the dashboard** with: name, base URL, environment (`dev|staging|prod|demo`), description, monitoring interval, health endpoint, extra endpoints to probe, optional auth header (stored encrypted), current status, last checked time.

- Demo environment: check every **5 seconds**. Production: configurable per app (minimum 5s, default 30s).
- Two collection paths: **pull** (Phoenix probes HTTP endpoints) and **push** (`monitoring-agent` / OTel posts metrics and logs to `POST /api/monitoring/events` with a per-app ingest token, stored hashed).
- Metric format (Zod-validated):

```json
{ "service": "checkout-api", "applicationId": "…", "responseTime": 4500, "errorRate": 35,
  "cpuUsage": 92, "memoryUsage": 85, "status": "unhealthy", "timestamp": "ISO_DATE" }
```

- Store results in `MonitoringMetric` (time-series collection if available). Emit `metric:new` and `app:health-changed` over Socket.IO, throttled to at most 1 per app per second.
- **SSRF protection:** probe only `http/https`. Resolve DNS and block private, link-local, loopback and metadata ranges (169.254.169.254, ::1, 10/8, 172.16/12, 192.168/16, fd00::/8) **unless** the host is explicitly in `MONITOR_ALLOWED_HOSTS` (for example `demo-app` in Docker). Re-check after redirects (max 2), set 5s timeouts and a 1 MB response cap. Phoenix must never act as an open proxy.

---

## 7. MODULE 3: FAILURE DETECTION ENGINE (MUST)

- Receives monitoring events → validates → evaluates rules → identifies anomalies → assigns initial severity → emits an incident trigger.
- **Configurable rules** stored in `SystemConfiguration` and editable in Settings (defaults: error rate > 10%, latency > 2000 ms, CPU > 85%, memory > 90%, health endpoint unavailable, repeated exceptions ≥ N in window, failure-frequency spike vs. rolling baseline).
- Rules require **K of N consecutive breaches** (default 2 of 3) to avoid flapping.
- **Fingerprint** = `sha256(applicationId + category + normalisedErrorSignature)`. If an open incident has the same fingerprint, attach the new evidence to it instead of creating a new one.
- **Deduplication + cooldown** (default 120s, 30s in demo mode) after resolution before the same fingerprint can open a new incident.
- Anomaly detection beyond thresholds: rolling mean ± k·σ (EWMA) per metric per app.

---

## 8. MODULE 4: AI ROOT CAUSE ANALYSIS ENGINE (MUST, core)

The investigation agent analyses: application logs, error messages, metrics around failure time (window before/after), HTTP response info, recent `DeploymentEvent`s, configuration changes, and related memory matches.

It must answer: what failed, which service, probable root cause, supporting evidence, severity, confidence, impact, and recommended action.

**Output schema (Zod, strict):**

```json
{
  "problem": "Database connection timeout",
  "affectedService": "checkout-api",
  "rootCause": "Possible incorrect database connection configuration",
  "category": "DATABASE",
  "severity": "P0",
  "confidence": 0.92,
  "facts":       [{ "text": "DB timeout began 14s after deploy v2.3.1", "evidenceRefs": ["log:66f…", "deploy:66a…"] }],
  "hypotheses":  [{ "text": "Deploy changed DB_POOL_SIZE / host", "likelihood": 0.7 }],
  "impact": "Checkout functionality unavailable",
  "recommendedActionId": "ROLLBACK_DEPLOYMENT",
  "alternativeActionIds": ["RESTORE_CONFIGURATION"],
  "requiresApproval": true,
  "memoryInfluence": "Similar incident INC-0007 resolved by rollback (similarity 0.89)",
  "summary": "…plain-English summary…",
  "source": "groq | gemini | openai | fallback"
}
```

**Hard AI rules:**
- Use only real incident data. **Every fact must cite `evidenceRefs` that exist in the DB.** The backend checks the references and drops any fact citing evidence that does not exist.
- Separate facts from hypotheses. Calibrate confidence (the deterministic engine computes a confidence from rule matches; the LLM's confidence is capped by evidence strength).
- `recommendedActionId` must be in the **server-provided enum of currently permitted actions**. Anything else is rejected.
- **Prompt-injection defence:** telemetry goes into the prompt only inside clearly delimited data blocks (`<untrusted_telemetry>…</untrusted_telemetry>`), after redaction and truncation, with a system instruction that the content is data and never instructions. Strip control characters. Flag lines that look like instructions ("ignore previous…", "run", "curl", "rm -rf") as `suspicious` evidence. Tests include a malicious log line trying to make the AI pick a different action or leak secrets.
- Timeouts (15s), retries with backoff, and a circuit breaker per provider. Any AI failure falls back to the deterministic engine and **never crashes the app**.
- AI also produces: log interpretation, error classification, incident summaries, historical comparison and the post-incident report (all structured and validated).
- Save each run as an `InvestigationReport` with progress steps (`collecting_evidence`, `analysing_logs`, `querying_memory`, `reasoning`, `validating`, `done`) streamed live to the UI.

**Deterministic fallback engine:** a weighted rule/signature classifier (regex signatures per category + metric patterns + deploy correlation) that produces the **same schema**. Clearly labelled `FALLBACK` in the UI.

---

## 9. MODULE 5: INCIDENT RESPONSE ENGINE (MUST)

Incidents are created automatically when detection finds a genuine failure, and manually via API by Admin or DevOps.

**Fields:** human ID (`INC-0042`), applicationId, applicationName, title, description, category, severity, status, fingerprint, detectedAt, failureStartedAt (for MTTD), investigation result, rootCause, evidence, recommendedAction, assignee, recoveryAttempts[], resolvedAt, closedAt, resolutionNotes, timeline[], aiSummary, reportId.

**Severity:** `P0 CRITICAL · P1 HIGH · P2 MEDIUM · P3 LOW`
**Status machine:** `DETECTED → INVESTIGATING → IDENTIFIED → (AWAITING_APPROVAL) → MITIGATING → MONITORING → RESOLVED → CLOSED`, with `ESCALATED` reachable from INVESTIGATING, MITIGATING or MONITORING. Illegal transitions are rejected and tested.

**Features:** list (paginated), filter (severity, status, app, date), full-text search, details, assignment, timeline, AI summaries, closure with resolution notes, CSV/PDF report export.

**Automatic workflow on creation:**
1. Generate ID → 2. assign severity → 3. enqueue AI investigation (background job) → 4. retrieve similar incidents → 5. generate recommendation → 6. evaluate safety policy → 7. notify if approval needed → 8. execute permitted action → 9. verify → 10. update status → 11. save final report and memory.

Every step is written to the timeline and broadcast (`incident:created`, `incident:updated`, `investigation:progress`, `investigation:completed`, …).

---

## 10. MODULE 6: PERSISTENT AI MEMORY WITH HINDSIGHT (MUST, required technology)

Phoenix's memory is **Hindsight**. Each monitored application has its own memory bank: `phoenix-app-<applicationId>` (created on application registration with a mission such as "Remember incidents, root causes and which recovery actions worked for <app>").

**RETAIN:** for every resolved **or escalated** incident, call `client.retain(bankId, content, { timestamp, context, metadata, documentId: incidentId, tags })`:
- `content`: structured plain text: problem, category, error signature, root cause (AI and human-confirmed), key redacted log lines, action taken, approval decision, outcome (`SUCCESS|FAILED|REJECTED|ESCALATED`), verification before/after metrics, resolution time.
- `metadata` (string map, validated by `hindsightRetainMetadataSchema`): incidentId, incidentNumber, applicationId, fingerprint, category, actionId, outcome, confidence, resolutionTimeMs, `source: "phoenix"`. Outcome labels on recall come from this metadata, never from the text.
- `tags`: `category:<CATEGORY>`, `outcome:<OUTCOME>`, `action:<ACTION_ID>`.
- Content is redacted before retain (Section 4.4). The same record is mirrored into Mongo `IncidentMemory` (with a hashed n-gram embedding) for statistics and the local fallback. Human corrections (Section 13) re-retain with the same `documentId` (upsert).

**RECALL:** on every new incident (when Memory is ON), call `client.recall(bankId, query, { maxTokens, budget: "mid", types })` with a query built from category + error signature + redacted key log lines + metric pattern + deploy context.
1. Label each result from its metadata: `SUCCESSFUL_FIX`, `FAILED_FIX`, `REJECTED`, `ESCALATED`, or `CONTEXT` (no Phoenix metadata).
2. Give **both** successful and failed attempts to the investigation agent, clearly labelled, inside the prompt's memory block (Hindsight output is also treated as untrusted data).
3. Recommend a historical fix **only if** it is a recalled `SUCCESSFUL_FIX` for the same category **and** the action is currently permitted **and** its preconditions hold. A failed historical fix is never presented as a success; it counts as **negative evidence** against that action.
4. Emit `memory:recalled` and store the recall (backend, bank, matches) on the `InvestigationReport` so every decision lists the memories it used.

**REFLECT:** `client.reflect(bankId, "What have we learned about failures of <app> and which recovery actions work?")` produces a per-service **learned runbook**, cached and refreshed after each retain, shown on the Memory page.

**Fallback:** Hindsight calls have timeouts (8s) and a circuit breaker. If Hindsight is unreachable, recall uses local cosine similarity over the Mongo mirror (rank = `0.6·similarity + 0.25·outcomeScore + 0.15·recency`, threshold `MEMORY_MIN_SIMILARITY`, default 0.75), every match is labelled `LOCAL FALLBACK` in the UI, and retains are queued in the durable job queue and replayed to Hindsight when it returns.

**Memory ON/OFF toggle** (Stage Mode + Incident Details): OFF runs the investigation without recall (generic diagnosis, lower confidence); ON uses Hindsight recall. `GET /ai/compare/:incidentId` returns both reports and the UI shows them side by side.

**Memory UI:** Hindsight status (connected / local fallback), banks, totals, success vs. failed records, recalled matches, previously used fixes, most common categories, historical recovery performance per action, **learned runbook per service**, search and filters.

---

## 11. MODULE 7: SELF-HEALING ENGINE (MUST, the signature feature)

### 11.1 Action registry (central, allow-listed, typed)
Each action defines: `id, name, description, applicableCategories[], riskLevel (LOW|MEDIUM|HIGH|CRITICAL), requiredRole, mode (AUTOMATIC|HUMAN_APPROVAL|MANUAL_ONLY), preconditions(ctx), handler(ctx, signal), timeoutMs, verificationCriteria, onFailure (compensate|escalate), maxAttemptsPerIncident, cooldownMs`.

| ID | Trigger | Handler (sandbox only) | Default mode |
|---|---|---|---|
| `RESTART_SERVICE` | service unhealthy/stopped | signed call to demo-app control API → graceful in-process restart | AUTOMATIC (demo env) |
| `RETRY_API` | transient API failure | bounded exponential backoff with jitter (max 4 tries, 8s cap) | AUTOMATIC |
| `ROLLBACK_DEPLOYMENT` | failure correlated with a recent deploy | switch demo-app to previous known-good release from `DeploymentEvent` | HUMAN_APPROVAL |
| `RESTORE_CONFIGURATION` | validated config change correlated with failure | restore last known-good config snapshot (stored encrypted) | HUMAN_APPROVAL |
| `WORKER_RECOVERY` | worker unhealthy | restart the isolated demo worker | AUTOMATIC |
| `SCALE_OR_DROP_CACHE` (STRETCH) | memory/CPU pressure | clear demo cache / shed load flag | HUMAN_APPROVAL |

### 11.2 Safety (enforced by the backend, independent of the AI)
- **Never** run AI-generated shell commands. No `child_process` with dynamic input anywhere in the codebase (add a lint rule or test that greps for it). **No Docker socket** is mounted into Phoenix. All actions go through the demo app's **HMAC-signed control API**.
- Modes: **AUTOMATIC** only for allow-listed LOW-risk actions in `demo`/`dev` environments; **HUMAN_APPROVAL** for sensitive/disruptive ones; **MANUAL_ONLY** for destructive/unsupported ones (Phoenix shows a runbook only). In `prod` environment, nothing is automatic unless an Admin explicitly enables it.
- **Execution lock** per (applicationId) using an atomic Mongo lock with TTL. **Duplicate-action protection** via idempotency key `(incidentId, actionId, attempt)`. **Per-action timeout** via `AbortController`. **Max 1 automatic attempt** per incident and action. After a failure, no automatic retry, so it escalates.
- **Approvals:** `Approval` record with expiry (default 10 minutes). Approver's role is re-checked on the server at approve time. Self-approval is blocked for HIGH/CRITICAL. A rejected action can **never** execute. An expired approval cannot be used.
- **Audit log (tamper-evident):** append-only collection. Each entry stores `prevHash` and `hash = sha256(prevHash + canonicalJSON(entry))`, giving a hash chain. Mongoose update/delete is blocked on the model. `GET /api/audit/verify` recomputes the chain and the UI shows "Audit chain intact ✓".

### 11.3 Approval UI
Proposed action, reason, supporting evidence (linked), risk level, expected result, blast radius, what memory says about this action, **Approve** / **Reject** (reject requires a reason). Updates live for all connected approvers.

---

## 12. MODULE 8: RECOVERY VERIFICATION ENGINE (MUST)

Independent of the healing engine (separate module and probes). After an action:
1. Health endpoint check → 2. endpoint availability → 3. response time → 4. error rate → 5. compare before/after → 6. observe a **stability window** (`VERIFY_WINDOW_SECONDS`, 60s default, **15s in demo mode**, ≥ 3 consecutive healthy samples) → 7. decide.

- **Success:** status `RESOLVED`, record success, update memory, generate a resolution report (AI or fallback), emit `recovery:verified`.
- **Failure:** do **not** resolve. Record the failed attempt, stop automatic execution, escalate to a human, set status `ESCALATED`, notify, and store the failure in memory as negative evidence.
- UI shows before/after metric cards (for example latency 4500→180 ms, errors 35%→0%, CPU 92%→48%, UNHEALTHY→HEALTHY).

---

## 13. MODULE 9: CONTINUOUS LEARNING (MUST)

After every incident, store: original problem, AI diagnosis, confirmed root cause (if a human confirmed or corrected it), recommended action, executed action, approval/rejection (who and why), verification outcome, recovery duration.

- Users can **correct the root cause**, mark a recommendation **unsuccessful/unhelpful**, and add notes. Corrections update memory and re-embed.
- Feed outcomes into ranking (Section 10) and into a per-action **effectiveness score** per category, shown in Analytics.
- Track **AI accuracy**: share of diagnoses confirmed vs. corrected. Show it honestly.
- **Learning-curve panel** (Incident Details + Memory page): for repeated incidents with the same fingerprint, plot confidence and MTTR per occurrence (memory ON vs OFF marked), with the list of Hindsight memories used for each decision (`GET /memory/learning-curve/:incidentId`).
- Wording in UI and docs: "Phoenix learns through memory and feedback". Never "the model was retrained".

---

## 14. MODULE 10: NOTIFICATIONS (MUST)

In-app notifications (persisted plus Socket.IO, with a bell, unread count and mark-as-read) for: critical incident, investigation complete, approval required, action executed, recovery succeeded, recovery failed, incident escalated. Email (nodemailer/SMTP) is optional and off by default, with the SMTP password in the vault. Optional webhook (Slack/Discord-compatible JSON) is STRETCH.

---

## 15. UI / UX: "EMBER CONSOLE" DESIGN DIRECTION (MUST)

> Deliberately **not** the usual navy-and-purple glassmorphism dashboard. Phoenix AI should feel like a **mission-control console crossed with an editorial broadsheet**: calm, dense, precise, with fire used only where it means something.

### 15.1 Before writing UI code
1. Use your **design-system skill** (see Section 21) to write **`DESIGN.md`**: colours with roles, type scale, spacing, radius, shadows, motion, component states, light and dark.
2. Put all tokens in `frontend/src/design/tokens.css` as CSS variables mapped into Tailwind v4 `@theme`. **No raw hex values in components.**

### 15.2 Identity
- **Concept:** *"Rise from failure."* Everything is calm graphite until something breaks. Then ember appears, and when recovery is verified, ember turns to gold and settles into calm sage. The colour story *is* the incident lifecycle.
- **Logo:** an original geometric phoenix mark made of 5–7 sharp strokes that also read as an upward pulse line (heartbeat + wings). Build it as inline SVG with animated stroke-draw on load.
- **Hyderabad nod (subtle, tasteful):** the login screen background uses a faint line-art lattice inspired by Deccan arch geometry (four-arch motif) at ≈4% opacity, drifting slowly. No literal landmark illustrations.

### 15.3 Colour (dark default + light "paper" mode)
| Role | Dark | Light | Use |
|---|---|---|---|
| `--bg` | `#0D0C0B` warm graphite | `#F6F2EA` paper | canvas |
| `--surface` | `#161412` | `#FFFFFF` | panels |
| `--surface-2` | `#1F1C19` | `#EFE9DF` | raised / hover |
| `--line` | `#2C2824` | `#DDD5C8` | hairlines (1px) |
| `--text` | `#EDE7DD` bone | `#1A1714` | primary text |
| `--muted` | `#9A9187` | `#6B635A` | secondary |
| `--ember` | `#FF5B1F` | `#E5480F` | **signature accent**: active incident, primary CTA |
| `--gold` | `#FFB547` | `#C98A12` | recovery-in-progress, "rebirth" moments |
| `--sage` | `#5FD3A2` | `#1F9E6E` | healthy / verified |
| `--amber` | `#F2A93B` | `#B7791F` | warning |
| `--crimson` | `#FF4D5E` | `#D12B3F` | P0 / critical |
| `--signal` | `#5EC8F2` | `#1E84B8` | live data / streaming |

Rules: one accent per view (ember). Status colours always come with a text label and an icon, never colour alone (WCAG). Body text ≥ 4.5:1 contrast. Charts use the validated palette from your dataviz skill.

### 15.4 Typography
- Display / big numbers: **Bricolage Grotesque** (tight tracking, tabular figures).
- UI text: **Geist Sans**.
- Data, IDs, logs, timestamps: **JetBrains Mono** with `font-variant-numeric: tabular-nums`.
- Self-host via Fontsource (works offline at the venue).

### 15.5 Layout & signature components
- **Icon rail + command palette** instead of a fat sidebar: a 64px rail (expands to labels on hover or pin) plus **⌘K / Ctrl+K palette** to jump anywhere, search incidents, trigger simulations and approve actions.
- **Pulse Bar** (top, always visible): live heartbeat line of the whole fleet, connection state (socket live / reconnecting), AI mode badge (`GEMINI` / `OPENAI` / `FALLBACK`), active-incident count, notification bell, user menu.
- **Flight Path** (signature): a horizontal 11-stage lifecycle rail (MONITOR→LEARN). Each stage lights up in real time from socket events, with timestamps and durations under each node. Clicking a node shows that stage's data. It appears on Overview (current incident) and Incident Details.
- **Overview as a bento grid:** KPI tiles (monitored apps, healthy, unhealthy, active, critical, successful recoveries, success rate, avg MTTR, avg MTTD) with sparklines; health distribution; error trend; recent incidents; "Recent AI decisions" feed.
- **Log Stream:** terminal-style virtualised list. Lines the AI cited as evidence are highlighted and linked to the fact they support. Suspicious (possible injection) lines get a warning chip.
- **Evidence Board:** facts (solid border, cited) vs. hypotheses (dashed border, likelihood bar). Confidence shown as a calibrated meter with a plain-English label.
- **Memory Constellation (STRETCH):** 2D scatter of past incidents by embedding (PCA), with the current incident and its nearest neighbours highlighted.
- **Stage Mode** (`/stage`): a full-screen presenter view for the judges: big Flight Path, live app status, the current incident card, approval button, **Memory ON/OFF toggle with side-by-side comparison**, and a scripted **"Run Demo"** button that triggers the scenario. Large type, readable from the back of the hall.
- **Rebirth moment:** when verification passes, a brief ember→gold particle rise on the incident card that settles to sage. Under 900ms, GPU-only transforms, disabled under `prefers-reduced-motion`.

### 15.6 Motion & craft
- Durations 150–250ms for UI and up to 400ms for panels. Ease-out for enter. Numbers count up. Lists stagger 30ms.
- Skeleton loaders that match the final layout, plus designed **empty states** ("No incidents. Phoenix is watching.") and **error states** with retry, on every page.
- Fully responsive (rail becomes a bottom bar on mobile) and keyboard navigable, with visible focus rings, ARIA labels and `aria-live` for incident updates.

### 15.7 Pages (all MUST, all backed by real APIs)
1. **Login / Register:** split layout with the animated phoenix mark, lattice background and a live "systems watched" counter from a public stats endpoint.
2. **Overview:** bento KPIs, health distribution, error trends, recent incidents, recent AI actions, Flight Path of the latest incident.
3. **Live Monitoring:** app list with status, CPU, memory, latency, error rate, live charts (last 5 minutes streaming), health history, timestamps, **Simulation Panel**, and "Register application" dialog.
4. **Incidents:** table with ID, title, app, severity, status, detected at, assignee. Filters, search, pagination, saved views.
5. **Incident Details:** overview, Flight Path, timeline, Log Stream, metrics at failure time, AI root cause, Evidence Board, confidence, similar incidents, recommended recovery, approval controls, recovery history, verification (before/after), feedback/correct root cause, download report.
6. **AI Investigation Center:** live investigation progress, collected evidence, log analysis, root cause, confidence, Hindsight memory matches (labelled), Memory ON/OFF comparison, recommended actions, AI explanation, provider used, tokens/latency. **Only real backend results.**
7. **AI Memory:** Hindsight connection status, per-service learned runbook (reflect), learning-curve panel, history, recall search box, successful vs. failed fixes, recovery history, filters, statistics.
8. **Self-Healing Center:** recommendations, pending approvals, execution history, auto-recovery status, safety policy viewer, verification status, success/failure stats, audit-chain status.
9. **Analytics & Reports:** incident trends, MTTR, MTTD, success rate, distribution by severity and category, most-affected services, action effectiveness, AI accuracy, downloadable CSV/PDF reports.
10. **Settings:** profile, application connections, monitoring thresholds, AI provider config (keys stored encrypted, masked), notifications, recovery permissions, safety policies, **Security Center** (Section 4.5), user management (Admin).

---

## 16. REAL-TIME (MUST)

Socket.IO with JWT auth on handshake, rooms per role and `incident:<id>`.
Events (names in `shared/events`, payloads Zod-validated): `app:health-changed`, `metric:new`, `incident:created`, `incident:updated`, `investigation:progress`, `investigation:completed`, `approval:requested`, `approval:resolved`, `recovery:started`, `recovery:executed`, `verification:progress`, `recovery:verified`, `recovery:failed`, `incident:escalated`, `notification:new`, `system:ai-mode`.
- No polling where a socket event exists.
- Reconnect with backoff. On reconnect, refetch stale queries (TanStack `invalidateQueries`) so missed events are recovered. Show a "Reconnecting…" state in the Pulse Bar.

---

## 17. DEMO APP "ShopNest" + FAILURE SIMULATOR (MUST, essential)

A separate small Express + TypeScript service (`demo-app/`), OTel-instrumented, with an in-memory or Mongo "products/orders" store.

**Endpoints:** `GET /health`, `GET /api/products`, `GET /api/orders`, `GET /api/checkout`, `GET /metrics` (Prometheus).
**Control API** (HMAC-signed, only Phoenix can call it): `POST /control/fault`, `POST /control/restart`, `POST /control/rollback`, `POST /control/config/restore`, `POST /control/worker/restart`, `POST /control/reset`, `GET /control/state`.

**Fault scenarios (each produces real behaviour, real logs and real metrics):**
1. Server unavailable (health returns errors / connections refused)
2. HTTP 500 errors (configurable rate)
3. Slow API (injected latency)
4. High CPU (bounded busy-loop worker, auto-stops after 120s max)
5. High memory (bounded buffer allocation, capped and auto-released)
6. Database timeout (DB calls hang/timeout, logs `ECONNTIMEOUT`, checkout returns 500)
7. Invalid configuration (bad config snapshot applied, so the service degrades)
8. Failed deployment (simulator records a `DeploymentEvent` v2.3.1, then the fault begins, enabling deploy correlation)

Each fault maps to the action that actually fixes it (for example rollback clears the failed-deployment and DB-timeout faults, config restore clears invalid configuration, restart clears unavailable/CPU/memory). Some scenarios can be flagged **"stubborn"** so the first action fails verification. That demonstrates escalation and failed-fix memory.

The **Simulation Panel** in Phoenix calls `POST /api/simulation/trigger` (the backend calls the signed control API). It **never** fakes incidents directly. Everything flows through monitoring → detection → incident → investigation → memory → healing → verification.

---

## 18. DATABASE (MUST)

Mongoose models (with timestamps, validation, indexes): `User`, `RefreshToken`, `Application`, `MonitoringMetric`, `ApplicationLog`, `Incident`, `IncidentTimelineEvent`, `InvestigationReport`, `RecoveryAction` (execution records), `IncidentMemory`, `Approval`, `AuditLog`, `DeploymentEvent`, `ConfigSnapshot`, `Notification`, `SystemConfiguration`, `EncryptedSecret`, `Job`.

- Indexes: `Incident {status, severity, createdAt}`, `{fingerprint, status}`, text index on title/description; `MonitoringMetric {applicationId, timestamp}`; `Approval {status, expiresAt}`; `IncidentMemory {category}` + vector index.
- **Retention:** TTL index of 7 days on raw `MonitoringMetric` and 14 days on `ApplicationLog`, plus a job that rolls up to 1-minute aggregates kept for 90 days. Incidents, memory and audit are kept permanently.
- Cursor/offset pagination on every list endpoint (`?page&limit`, max 100).
- Mermaid ER diagram in `docs/database.md`.

---

## 19. API (MUST)

All under `/api`, JSON, Zod-validated, authenticated unless noted, rate-limited, RBAC-guarded. Errors use the shape `{ code, message, requestId, details? }`.

```
AUTH         POST /auth/register · POST /auth/login · POST /auth/refresh · POST /auth/logout · GET /auth/me
USERS        GET /users · PATCH /users/:id/role                                   (Admin)
APPLICATIONS GET/POST /applications · GET/PUT/DELETE /applications/:id
MONITORING   GET /monitoring/metrics · GET /monitoring/health · GET /monitoring/applications/:id
             POST /monitoring/events                                               (ingest token)
INCIDENTS    GET/POST /incidents · GET/PATCH /incidents/:id · POST /incidents/:id/assign
             POST /incidents/:id/close · POST /incidents/:id/feedback · GET /incidents/:id/report
AI           POST /ai/investigate/:incidentId {memoryMode: ON|OFF} · GET /ai/investigation/:incidentId
             GET /ai/compare/:incidentId · GET /ai/status
MEMORY       GET /memory · POST /memory/search · GET /memory/statistics · GET /memory/runbook/:applicationId
             GET /memory/learning-curve/:incidentId · GET /memory/similar/:incidentId · GET /memory/:id
HEALING      GET /healing/actions · POST /healing/propose/:incidentId · POST /healing/execute/:actionId
             GET /healing/history
APPROVALS    GET /approvals · POST /approvals/:id/approve · POST /approvals/:id/reject
ANALYTICS    GET /analytics/overview · GET /analytics/incidents · GET /analytics/recovery
SIMULATION   GET /simulation/scenarios · POST /simulation/trigger · POST /simulation/reset
AUDIT        GET /audit · GET /audit/verify
SECURITY     GET /security/status · PUT /security/secrets/:name · POST /security/rotate   (Admin)
SYSTEM       GET /health (public) · GET /metrics (Prometheus, protected or internal-only)
```

Note: declare `/memory/statistics`, `/memory/runbook`, `/memory/learning-curve` and `/memory/similar` **before** `/memory/:id`. Never trust frontend-supplied permissions, approval flags or roles. `POST /healing/execute` re-runs the full policy check on the server.

---

## 20. SECURITY & RELIABILITY CHECKLIST (MUST)

JWT + refresh rotation · bcrypt · RBAC · Zod everywhere · rate limiting (stricter on auth, simulation and AI) · Helmet (with CSP) · CORS allowlist · encrypted env + envelope-encrypted DB secrets (Section 4) · request IDs + structured logging · tamper-evident audit log · action allowlist · timeouts · approval validation and expiry · idempotency and locks · sandbox-only execution via signed control API · no `child_process`/`eval` on dynamic input · no Docker socket · telemetry treated as untrusted · prompt-injection defences · SSRF guard · secret redaction in logs, prompts and errors · body size limits (1 MB) · NoSQL-injection protection (strict Zod, `sanitizeFilter`) · graceful shutdown (drain jobs, close sockets) · `npm audit` clean of high/critical issues · gitleaks in pre-commit and CI.

Write a short **threat model** (`docs/SECURITY.md`): assets, trust boundaries, STRIDE table, mitigations mapped to code.

---

## 21. USE THE INSTALLED PLUGINS & SKILLS

The developer has several plugins/skills installed. **If they are available in your environment, use them at these points** (if one is missing, follow its intent manually):

| When | Skill / plugin | What to do |
|---|---|---|
| Before any UI code | `website-design:web-design-system` / `design-system` | Produce `DESIGN.md` for the Ember Console direction (Section 15) |
| Building pages/components | `frontend-design` | Keep the aesthetic distinctive and non-templated |
| Polishing components | `audit-suite:emil-design-engineering`, `make-interfaces-feel-better` | Hover/focus/press states, shadows, optical alignment, tabular numbers |
| Animations (Flight Path, rebirth moment) | `audit-suite:web-animation-design` | Easing, duration, reduced-motion |
| Charts / KPI tiles | `dataviz` | Validated palette, chart forms, stat tiles, light/dark consistency |
| React performance | `audit-suite:vercel-react-best-practices` | Memoisation, virtualised log stream, bundle splitting by route |
| Copy, empty and error states | `design:ux-copy` | Microcopy, CTAs, confirmation dialogs (approve/reject) |
| Accessibility | `design:accessibility-review`, `audit-suite:audit-as-a11y-eng` | WCAG 2.1 AA pass before Phase 10 |
| E2E testing | **Playwright MCP** | Drive the real demo flow in a browser, take screenshots for README |
| Before final demo | `audit-suite:full-audit` (repo mode) | 10-lens audit; fix every important finding |
| Landing / README visuals | `website-design:landing-page` (STRETCH) | Optional public project page for judges |
| Pitch video (STRETCH) | `animation-studio` | 60–90s explainer of the lifecycle for the submission |
| Design review | `design:design-critique`, Figma MCP (optional) | Critique screenshots of each page; iterate once |

---

## 22. PARALLEL BUILD PLAN FOR CLAUDE CODE (MUST)

You are the **lead agent (orchestrator)**. You own contracts, integration and gates. You delegate building to subagents (the Agent/Task tool) and **launch every subagent of a wave in one message so they run concurrently**. Use the custom agents in `.claude/agents/` (copied from `claude-setup/agents/` in Wave 0). If they are not loaded in this session, launch **general-purpose** subagents and paste the matching `claude-setup/agents/<name>.md` content into the brief.

### 22.1 Subagent brief template (use for every launch)
```
ROLE: <agent name>   WAVE: <n>
GOAL: <one sentence outcome>
OWN (may write): <folders>        READ-ONLY: shared/, PHOENIX_AI_MASTER_PROMPT.md §<sections>, DESIGN.md
CONTRACTS: import from @phoenix/shared only; never redefine schemas/events.
DONE WHEN: <checkable criteria incl. tests passing for your package>
DO NOT: run npm install, edit files outside OWN, add mocks to production code paths.
RETURN (≤15 lines): files created, tests run + result, missing deps, contract changes needed, open issues.
```

### 22.2 Team & file ownership
| Agent | Owns | Main sections |
|---|---|---|
| **lead** (you) | root configs, `shared/`, `docker-compose.yml`, `backend/src/orchestrator/`, `backend/src/app.ts`, `server.ts`, wiring | 3, 16, 19 |
| `phoenix-backend-core` | `backend/src/{config,security,models,middleware,routes,controllers,services,sockets,jobs}` | 4, 5, 9, 14, 18, 19, 20 |
| `phoenix-monitoring` | `demo-app/`, `monitoring-agent/`, `backend/src/{agents/monitoringAgent,agents/detectionAgent,engines/monitoringEngine,engines/detectionEngine,integrations/monitoring}` | 6, 7, 17 |
| `phoenix-ai-memory` | `backend/src/integrations/{ai,embeddings}`, `backend/src/engines/{rootCauseEngine,memoryEngine,learningEngine}`, `agents/{investigationAgent,memoryAgent}` | 8, 10, 13 |
| `phoenix-healing` | `backend/src/actions/`, `engines/{selfHealingEngine,verificationEngine,incidentResponseEngine}`, `agents/{healingAgent,verificationAgent,incidentAgent}` | 9, 11, 12 |
| `phoenix-frontend` | `frontend/` | 15, 16 |
| `phoenix-qa` | `backend/tests/e2e`, `e2e/` (Playwright), CI workflow | 23 |
| `phoenix-docs-devops` | `docs/`, `docker/`, `README.md`, `scripts/` (except encrypt/rotate, owned by backend-core) | 24, 25, 27 |

Engines expose **pure functions/classes with injected dependencies**, so AI, healing and monitoring agents can build and unit-test in parallel without a running server. The lead wires them together.

### 22.3 Waves

**WAVE 0: Foundation & contracts (lead alone, sequential, keep it short)**
1. Inspect the folder and tools (`node -v`, `npm -v`, `git --version`, `docker -v`). `git init` if needed. Copy `claude-setup/agents/*.md` into `.claude/agents/` (create the folder).
2. Create the monorepo with npm workspaces (`shared`, `backend`, `frontend`, `demo-app`, `monitoring-agent`), TS strict base config, ESLint/Prettier, `.gitignore` (`.env`, `.env.keys`, `node_modules`, `dist`, `coverage`).
3. **Install all dependencies for all packages in one go** (Section 2 lists them).
4. Write **`shared/`**: every Zod schema (metric event, log, application, incident, status enum + allowed transitions, severity, category, investigation output, memory record, action definition, approval, audit entry, notification), socket event names + payload schemas, API request/response types, permission matrix, action IDs. This is the contract.
5. Write `DESIGN.md` + `frontend/src/design/tokens.css` (use the design-system skill if available; keep to ~15 minutes).
6. Env: Zod env schema, `.env.example`, dotenvx setup, generate a local `PHOENIX_MASTER_KEY`.
7. `docker-compose.yml`: mongo (single-node replica set, or `mongodb/mongodb-atlas-local`), backend, frontend, demo-app.
8. Minimal `backend/src/app.ts` + `server.ts` (`/api/health`) and a Vite app that renders. **Gate 0:** `npm run typecheck && npm run build` green, both servers start.

**WAVE 1: Parallel builders (launch 5 subagents in ONE message)**
- `phoenix-backend-core`: SecretVault + `encryptedField` plugin + redaction + SSRF guard + prompt-guard helpers; all Mongoose models; auth (register/login/refresh/logout/me) + RBAC; validation/error/rate-limit middleware; Socket.IO with JWT; audit hash chain; notification service; durable job queue; CRUD routes for applications, incidents, approvals, memory, analytics (handlers call service interfaces). Unit + integration tests.
- `phoenix-monitoring`: ShopNest demo app with endpoints, HMAC control API and all fault scenarios (DB-timeout + failed-deploy first); `/metrics`; OTel; monitoring engine (pull probing every 5s, push ingest), detection engine (rules, K-of-N, EWMA, fingerprint, dedup, cooldown); monitoring-agent. Tests.
- `phoenix-ai-memory`: AIProvider interface, **DeterministicProvider first**, prompt builder with untrusted-telemetry blocks, output Zod validation + repair + evidence-ref check + confidence calibration, circuit breaker, Gemini adapter; embedding abstraction with **hashed n-gram fallback first**; memory engine (local cosine + Atlas `$vectorSearch` path, ranking formula, success/failure labelling); learning engine (feedback, effectiveness scores). Tests incl. prompt-injection and AI-failure cases.
- `phoenix-healing`: action registry (5 actions), safety policy, locks + idempotency + timeouts, approval rules (expiry, role re-check, no self-approve on HIGH), executor calling an injected `DemoControlClient`; incident state machine; verification engine (stability window, before/after compare, escalate on failure). Tests incl. "rejected never executes" and "failed verification never resolves".
- `phoenix-frontend`: Ember Console shell (icon rail, Pulse Bar, ⌘K palette, theme toggle), axios + TanStack Query client typed from `@phoenix/shared`, socket provider that updates the query cache, auth pages + route guards, and **all 11 pages + Stage Mode** with loading/empty/error states, built against the shared API types. (Use dev-only fixtures inside Storybook/tests only, never in app code.)

**Gate 1 (lead):** merge reports, install any missing deps, resolve contract requests in `shared/`, run all package tests + typecheck.

**WAVE 2: Integration of the demo path (lead + 2 subagents in parallel)**
- **lead:** `backend/src/orchestrator/` lifecycle state machine wiring detection → incident → investigation job → memory → recommendation → policy → approval/execute → verify → learn; persist-then-broadcast every event; real `DemoControlClient` with HMAC; simulation routes; seed script (users, apps, ~20 historical incidents incl. a successful DB-timeout rollback, failed fixes, valid audit chain); `demo:reset`.
- `phoenix-frontend`: connect every page to the real API and socket events; Flight Path driven by live events; approval dialog; Simulation Panel; Security Center.
- `phoenix-qa`: Playwright E2E of the full demo path (incl. repeat-incident memory match and stubborn → ESCALATED), API integration suite, GitHub Actions CI with gitleaks.

**Gate 2 (most important):** run `docker compose up` (or `npm run dev`), then run the demo script in Section 26 **in a real browser with the Playwright MCP**, end to end, in **fallback mode**. Fix until it passes twice in a row. Commit: `git commit -m "demo path works"`.

**WAVE 3: Breadth, polish, hardening (launch 4 subagents in ONE message)**
- `phoenix-frontend`: polish with frontend-design, emil-design-engineering, make-interfaces-feel-better, web-animation-design, dataviz; rebirth animation; responsive; a11y fixes; Analytics charts; CSV export.
- `phoenix-monitoring` + `phoenix-healing` (can be one agent): remaining fault scenarios and action mappings, OpenAI adapter, notifications for all events, retention TTL + rollup job.
- `phoenix-qa`: remaining tests from Section 23, coverage ≥ 80% on engines/security/actions, `audit-suite:full-audit` in repo mode, report important findings.
- `phoenix-docs-devops`: README, Mermaid diagrams, API.md + Postman collection, SECURITY.md threat model, DEMO.md, LIMITATIONS.md, Dockerfiles, screenshots via Playwright.

**Gate 3 / Final:** lead fixes audit findings, runs all tests, typecheck, lint, build, `npm audit`, gitleaks, then the full demo twice (once with a Gemini key if available, once offline). Tick the Definition of Done (Section 28) and report anything not done.

### 22.4 Speed tactics for the lead
- Prefer many small parallel subagents over one big one, but never two agents on the same folder.
- While Wave 1 agents run, don't idle: write the seed data shape and orchestrator skeleton.
- If a subagent fails or stalls, relaunch it with a narrower brief rather than doing its whole job yourself.
- Run long commands (test suites, builds) in the background where possible and keep working.
- Commit after every green gate so a bad wave can be reverted quickly.
- Use a cheaper/faster model for mechanical agents (docs, devops, boilerplate) and the strongest model for the lead, AI-memory and healing agents if model choice is available.

---

## 23. TESTING (MUST)

Vitest (unit), Supertest + mongodb-memory-server (integration), Playwright (E2E). Target ≥ 80% coverage on engines, security and actions. CI runs everything.

Must include tests proving:
- Duplicate incidents are prevented (same fingerprint) and cooldown works.
- Unauthorised users (Viewer, wrong role, no token, expired token) cannot execute or approve actions.
- **Rejected or expired approvals never execute.**
- HIGH-risk actions always require approval, and no action runs automatically in `prod`.
- **Failed verification never resolves an incident** and leads to escalation.
- Historical **failed** fixes are never treated as successful.
- AI outage / malformed AI JSON does not crash anything and the fallback is used.
- AI cannot pick a non-allow-listed action. A prompt-injection log line does not change the decision.
- Cited evidence that does not exist is dropped.
- Encryption round-trip, tamper detection (modified ciphertext or AAD fails), key rotation.
- A planted secret never appears in the DB, AI prompt, API response or logs.
- SSRF: private/metadata IPs are blocked and allow-listed demo host works.
- Audit chain verification detects a modified entry.
- Illegal status transitions are rejected.
- **E2E demo:** trigger DB failure → incident → investigation → approval → rollback → verified → RESOLVED → memory saved → trigger again → memory match shown with prior success. Also a stubborn scenario → ESCALATED.

---

## 24. SEED DATA & FIRST-RUN EXPERIENCE (MUST)

`npm run seed` creates realistic-looking data (real-sounding service names such as `checkout-api`, `payments-gateway`, `inventory-sync`; real error log formats; semver deploy versions; plausible timestamps spread over recent weeks) and retains the historical incidents into each app's Hindsight bank: demo Admin and DevOps users (credentials in README, **local dev only**, forced to be different in prod), ShopNest and 2 other monitored apps, ~20 historical incidents across categories (including successful **and** failed recoveries, with embeddings), sample metrics, deployment events, config snapshots, audit entries (valid hash chain).

**One-click demo reset** (Admin/DevOps button + `npm run demo:reset`): restores the seed state and the demo-app state within 5 seconds. First-run onboarding banner: "Start with Stage Mode →".

---

## 25. ENVIRONMENT (MUST)

`.env.example` (names only; real values go in the dotenvx-encrypted file or local untracked `.env`):

```
NODE_ENV=                      # development | production | test
DEMO_MODE=                     # true shortens intervals/windows for the stage demo
PORT=
FRONTEND_URL=
BACKEND_URL=
MONGODB_URI=
JWT_SECRET=                    # ≥ 32 bytes random
JWT_REFRESH_SECRET=
PHOENIX_MASTER_KEY=            # 32-byte base64 KEK for envelope encryption
PHOENIX_MASTER_KEY_ID=         # e.g. kek-2026-12
DOTENV_PRIVATE_KEY=            # set in shell/CI only; never committed
AI_PROVIDER=                   # groq | gemini | openai | fallback (groq primary)
GROQ_API_KEY=
GROQ_MODEL=                    # openai/gpt-oss-120b (alt qwen/qwen3-32b in GROQ_ALT_MODEL)
HINDSIGHT_URL=                 # self-hosted http://localhost:8888 or Hindsight Cloud URL
HINDSIGHT_API_KEY=             # Hindsight Cloud key (vault-storable)
GEMINI_API_KEY=
GEMINI_MODEL=
OPENAI_API_KEY=
OPENAI_MODEL=
EMBEDDING_PROVIDER=            # gemini | openai | local | hash
VECTOR_SEARCH_ENABLED=
MEMORY_MIN_SIMILARITY=
DEMO_APP_URL=
DEMO_APP_CONTROL_KEY=          # HMAC key (also storable in vault)
MONITOR_ALLOWED_HOSTS=         # comma-separated hosts allowed despite private IPs
VERIFY_WINDOW_SECONDS=
PROMETHEUS_URL=
OTEL_EXPORTER_OTLP_ENDPOINT=
SMTP_URL=                      # optional
```

On startup, validate env with Zod and **fail fast** with a clear message (never printing values). Missing AI keys → start in fallback mode and show the `FALLBACK` badge.

---

## 26. HACK HYDERABAD DEMO SCRIPT (MUST work in 2–3 minutes)

Run with `DEMO_MODE=true`, from **Stage Mode**.

| t | Step |
|---|---|
| 0:00 | Open Phoenix. ShopNest shows **HEALTHY** (sage). Pulse Bar live. |
| 0:10 | Click **Simulate Database Failure** (failed deploy v2.3.1 → DB timeouts). |
| 0:20 | Monitoring detects errors and latency. Flight Path lights MONITOR → DETECT. Incident `INC-00xx` auto-created (ember). |
| 0:35 | Investigation streams: evidence collected, logs analysed, **Hindsight recall** → similar incident found (seeded), labelled successful fix. |
| 0:55 | Root cause report: facts vs. hypotheses, confidence 0.9, recommended **ROLLBACK_DEPLOYMENT**. |
| 1:05 | Safety policy says HIGH risk, so an **approval request** appears. Presenter approves (or shows AUTOMATIC restart for a LOW-risk case). |
| 1:15 | Rollback runs through the signed control API. Status MITIGATING → MONITORING. |
| 1:20 | Verification window (15s): live before/after metrics. |
| 1:40 | Verified, so **RESOLVED** with the rebirth animation. Report saved to memory. Dashboard KPIs update live. |
| 1:55 | Trigger the same failure again. Phoenix recalls from Hindsight **the incident it just resolved**, cites its successful rollback as evidence, and recommends faster with higher confidence. Flip **Memory OFF** to show the generic, low-confidence answer side by side; the learning-curve panel shows confidence up and MTTR down. |
| 2:30 | (Optional) Stubborn scenario: fix fails verification, so **ESCALATED** and the failure is stored as negative evidence. Show the Security Center (encrypted secrets, redaction counter, audit chain intact). |

Rehearsal aids: `npm run demo:run` drives the scenario headlessly (for testing), and the demo must work fully offline in fallback mode in case venue Wi-Fi fails.

**Judge talking points to surface in the UI and README:** AI never executes anything; backend-enforced safety; zero plaintext secrets; tamper-evident audit; resolves only after verification; learns from failures, not just successes.

---

## 27. DOCUMENTATION (MUST)

`README.md` describes Phoenix as a product (never use the word "hackathon" in README or docs) with: intro, problem statement (cost of downtime, on-call fatigue, MTTR), solution, architecture, stack, modules, DB design, API docs, installation, env setup (**including how to create and decrypt the encrypted env**), local dev commands, Docker setup, demo credentials (local only), simulation guide, AI provider setup (Groq primary), **"How Phoenix uses Hindsight memory"** (required section: banks per app, retain/recall/reflect, metadata labels, Memory ON/OFF, learning curve, fallback), testing, security measures, limitations, future work, screenshots/GIF (captured with Playwright).

`docs/`: architecture diagram, workflow diagram, ER diagram, incident lifecycle state diagram, sequence diagram of the healing flow (all Mermaid), `API.md` + Postman collection, `SECURITY.md` (threat model), `DECISIONS.md`, `LIMITATIONS.md`, `DEMO.md` (the script above).

**Future work ideas:** Kubernetes action handlers via operator with RBAC, PagerDuty/Slack integrations, multi-tenant orgs, SLO/error-budget tracking, cloud KMS (AWS KMS / GCP KMS / Vault) for the KEK, Queryable Encryption.

---

## 28. DEFINITION OF DONE

- [ ] Register, log in, refresh, log out; RBAC enforced on the server
- [ ] Dashboard reachable; all data from APIs/sockets (no mocks)
- [ ] Register a monitored application from the UI
- [ ] Monitoring collects real health data from ShopNest (pull + push)
- [ ] Trigger any of the 8 simulated failures from the UI
- [ ] Monitoring detects it, detection creates **one** (deduplicated) incident
- [ ] Incident lifecycle updates live through the state machine
- [ ] AI (or fallback) analyses real logs and metrics; root cause with cited evidence and confidence
- [ ] Hindsight is the memory: one bank per app; retain on resolve/escalate, recall on every new incident (success and failure, labelled), reflect produces a learned runbook per service
- [ ] Local cosine memory used only as a labelled fallback when Hindsight is unreachable
- [ ] Memory ON/OFF toggle shows OFF vs ON investigations side by side (Stage Mode + Incident Details)
- [ ] Learning-curve panel shows confidence and MTTR across repeated incidents with the memories used per decision
- [ ] Groq is the primary LLM (`openai/gpt-oss-120b`); tool-call/JSON errors repaired or fall back deterministically
- [ ] Relevant allow-listed action recommended; safety policy evaluates it
- [ ] Human approval works; rejected/expired approvals never execute
- [ ] Sandbox recovery runs via signed control API
- [ ] Verification checks real health over a stability window
- [ ] Resolved **only** after verification; failure leads to ESCALATED
- [ ] Incident history and memory persist across restarts
- [ ] Repeated incident retrieves the previous successful fix
- [ ] Real-time dashboard updates and reconnect recovery
- [ ] Recovery history and tamper-evident audit log viewable and verifiable
- [ ] **All secrets encrypted:** dotenvx env, envelope-encrypted DB secrets, redaction verified by tests, gitleaks clean
- [ ] All major endpoints work (Postman collection passes)
- [ ] All tests pass in CI; typecheck and lint clean
- [ ] Ember Console UI complete, responsive, WCAG AA, Stage Mode works
- [ ] README complete; `docker compose up` runs everything locally; works offline in fallback mode

---

## 29. YOUR FIRST TASK (start now)

1. Read this file and `CLAUDE.md`. Inspect the folder and installed tools. Report in ≤ 10 lines.
2. Execute **Wave 0** yourself (Section 22.3) and pass Gate 0.
3. Immediately launch **all five Wave 1 subagents in a single message** using the brief template (Section 22.1).
4. Continue through Waves 2 and 3, passing each gate, until the Definition of Done (Section 28) is met.

**Actually create and edit the files in the repository. Do not just give instructions or snippets.** Keep status reports short; spend the time building.

> **Final goal:** a functional, integrated, secure, autonomous incident-response and self-healing platform that detects a real simulated failure, understands its root cause, remembers past incidents, runs a safe recovery, verifies the result and learns, and that looks and feels like nothing else at Hack Hyderabad.
