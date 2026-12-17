# Architecture

## System

```mermaid
flowchart TB
  subgraph Client
    FE[Frontend<br/>React 19 + Vite]
  end
  subgraph Backend[Backend: Express 5 + Socket.IO]
    API[Core API<br/>routes/index.ts]
    LEAD[Orchestrator API<br/>orchestrator/routes.ts]
    ORCH[Orchestrator]
    MON[Monitoring engine]
    DET[Detection engine]
    RCA[Investigation agent<br/>root cause engine]
    HEAL[Healing: policy, approvals, executor]
    VER[Verification engine]
    MEM[Memory engine + agent]
    Q[Durable job queue + worker]
    SEC[SecretVault, redaction,<br/>prompt guard, SSRF, audit chain]
  end
  DB[(MongoDB)]
  HS[(Hindsight<br/>bank per app)]
  LLM[Groq / Gemini / OpenAI<br/>or deterministic fallback]
  SHOP[ShopNest demo app<br/>/control signed API]
  AG[monitoring-agent]

  FE <-->|REST, Socket.IO| API
  FE <--> LEAD
  AG -->|ingest token| LEAD
  MON -->|safeFetch probes| SHOP
  MON --> DET --> ORCH
  ORCH --> RCA --> LLM
  RCA --> MEM --> HS
  MEM --> DB
  ORCH --> HEAL -->|HMAC-signed| SHOP
  HEAL --> VER --> ORCH
  ORCH --> Q
  API --> DB
  SEC -.-> API
```

## Incident lifecycle

Legal transitions are defined in `shared/src/constants/enums.ts` (`ALLOWED_TRANSITIONS`) and enforced by `incidentResponseEngine.transition`. `RESOLVED` is reachable only from `MONITORING`.

```mermaid
stateDiagram-v2
  [*] --> DETECTED
  DETECTED --> INVESTIGATING
  INVESTIGATING --> IDENTIFIED
  INVESTIGATING --> ESCALATED
  IDENTIFIED --> AWAITING_APPROVAL: policy requires approval
  IDENTIFIED --> MITIGATING: policy allows automatic
  IDENTIFIED --> ESCALATED
  AWAITING_APPROVAL --> MITIGATING: approved
  AWAITING_APPROVAL --> ESCALATED: rejected or expired
  MITIGATING --> MONITORING: action succeeded
  MITIGATING --> ESCALATED
  MONITORING --> RESOLVED: verification passed
  MONITORING --> ESCALATED: verification failed
  RESOLVED --> CLOSED
  ESCALATED --> INVESTIGATING
  ESCALATED --> MITIGATING
  ESCALATED --> CLOSED
  CLOSED --> [*]
```

## Healing sequence (demo path)

```mermaid
sequenceDiagram
  actor Op as Operator
  participant API as Backend API
  participant Sim as Simulation
  participant Shop as ShopNest
  participant Mon as Monitoring + Detection
  participant Orc as Orchestrator
  participant Mem as Memory (Hindsight)
  participant AI as AI provider
  participant Pol as Safety policy
  participant Ver as Verification

  Op->>API: POST /api/simulation/trigger
  API->>Shop: signed POST /control/fault
  Mon->>Shop: probe, see errors and latency
  Mon->>Orc: incident created (DETECTED)
  Orc->>Mem: recall (bank phoenix-app-id)
  Mem-->>Orc: matches labelled SUCCESSFUL_FIX / FAILED_FIX
  Orc->>AI: redacted untrusted_telemetry + memory
  AI-->>Orc: report + actionId from allowed list
  Orc->>Pol: evaluate action
  alt approval required
    Pol-->>Op: approval request
    Op->>API: POST /api/approvals/:id/approve
  end
  Orc->>Shop: signed rollback or restart
  Orc->>Ver: stability window (MONITORING)
  Ver-->>Orc: before/after metrics pass
  Orc->>Orc: RESOLVED
  Orc->>Mem: retain outcome, reflect runbook
```

## Data model (ER)

Collections are in `backend/src/models/`. Selected fields only.

```mermaid
erDiagram
  USER ||--o{ REFRESH_TOKEN : has
  USER ||--o{ INCIDENT : assigned
  APPLICATION ||--o{ INCIDENT : has
  APPLICATION ||--o{ MONITORING_METRIC : emits
  APPLICATION ||--o{ APPLICATION_LOG : emits
  APPLICATION ||--o{ DEPLOYMENT_EVENT : has
  APPLICATION ||--o{ CONFIG_SNAPSHOT : has
  APPLICATION ||--o{ INCIDENT_MEMORY : "bank per app"
  APPLICATION ||--o{ EXECUTION_LOCK : locks
  INCIDENT ||--o{ INCIDENT_TIMELINE_EVENT : records
  INCIDENT ||--o{ INVESTIGATION_REPORT : has
  INCIDENT ||--o{ RECOVERY_ACTION : runs
  INCIDENT ||--o{ APPROVAL : requests
  INCIDENT ||--o| INCIDENT_MEMORY : retained_as
  NOTIFICATION }o--|| INCIDENT : about
  AUDIT_LOG
  ENCRYPTED_SECRET
  SYSTEM_CONFIGURATION
  JOB
  REDACTION_STAT
  METRIC_ROLLUP
  COUNTER
  USER { string email string role }
  APPLICATION { string name string environment string status string ingestToken }
  INCIDENT { string number string status string fingerprint string category }
  INCIDENT_MEMORY { string outcome string actionId float confidence array embedding }
  AUDIT_LOG { int seq string prevHash string hash }
```

## Memory flow

See "How Phoenix uses Hindsight memory" in the [README](../README.md). Code: `backend/src/integrations/memory/` (stores), `backend/src/engines/memoryEngine.ts` (recall, retain, reflect, replay), `backend/src/agents/memoryAgent.ts`, `backend/src/orchestrator/memoryPort.ts` (API view), `backend/src/orchestrator/orchestrator.ts` (`investigate`, `learn`).

## Deployment

`docker-compose.yml` runs mongo, hindsight, demo-app, backend and frontend (nginx, `docker/nginx.conf`). Images are built from `docker/*.Dockerfile` and receive configuration only through runtime environment variables.
