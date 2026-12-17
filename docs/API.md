# API reference

Base path `/api`. JSON in and out. Source: `backend/src/routes/index.ts` (core) and `backend/src/orchestrator/routes.ts` (monitoring, AI, healing, simulation); body and query schemas come from `@phoenix/shared`. All bodies are strict Zod objects: unknown fields are rejected.

Auth: `Authorization: Bearer <accessToken>`. "Permission" is enforced server-side (roles: ADMIN has all; DEVOPS has incidents read/write, `ai:investigate`, `approvals:decide`, `memory:read`, `feedback:write`, `simulation:run`, `audit:read`; VIEWER has `incidents:read`, `memory:read`, `audit:read`). "auth" means any signed-in user. Rate limits per IP: general 600/min, auth 30/15 min, simulation 10/min, AI 20/min, ingest 1200/min.

Paginated lists accept `page` and `limit` (default 20, max 100).

## Public

| Method | Path                 | Permission   | Notes                                                                                       |
| ------ | -------------------- | ------------ | ------------------------------------------------------------------------------------------- |
| GET    | `/health`            | none         | status, db, `aiMode`, `aiProvider`, `memoryBackend`, uptime                                 |
| GET    | `/analytics/public`  | none         | public stats                                                                                |
| POST   | `/monitoring/events` | ingest token | Header `x-phoenix-ingest-token`; body is an ingest batch (`ingestBatchSchema`); returns 202 |

## Auth

| Method | Path             | Permission | Body                                                            |
| ------ | ---------------- | ---------- | --------------------------------------------------------------- |
| POST   | `/auth/register` | none       | `{ name, email, password }` (min 10 chars, upper, lower, digit) |
| POST   | `/auth/login`    | none       | `{ email, password }`                                           |
| POST   | `/auth/refresh`  | none       | refresh token cookie                                            |
| POST   | `/auth/logout`   | optional   | none                                                            |
| GET    | `/auth/me`       | auth       |                                                                 |

## Users

| Method | Path              | Permission     | Body / query         |
| ------ | ----------------- | -------------- | -------------------- |
| GET    | `/users`          | `users:manage` | `page, limit, role?` |
| PATCH  | `/users/:id/role` | `users:manage` | `{ role }`           |

## Applications

| Method | Path                             | Permission       | Body / query                                 |
| ------ | -------------------------------- | ---------------- | -------------------------------------------- |
| GET    | `/applications`                  | `incidents:read` | `page, limit, environment?, status?`         |
| POST   | `/applications`                  | `apps:manage`    | `applicationInputSchema`                     |
| GET    | `/applications/:id`              | `incidents:read` |                                              |
| PUT    | `/applications/:id`              | `apps:manage`    | `applicationUpdateSchema` (partial of input) |
| DELETE | `/applications/:id`              | `apps:manage`    |                                              |
| POST   | `/applications/:id/ingest-token` | `apps:manage`    | rotates the push-ingest token                |

## Incidents

| Method | Path                      | Permission        | Body / query                                                         |
| ------ | ------------------------- | ----------------- | -------------------------------------------------------------------- |
| GET    | `/incidents`              | `incidents:read`  | `page, limit` plus `incidentListQuerySchema` filters                 |
| POST   | `/incidents`              | `incidents:write` | `{ applicationId, title, description?, category?, severity? }`       |
| GET    | `/incidents/export`       | `incidents:read`  | list filters; CSV                                                    |
| GET    | `/incidents/:id`          | `incidents:read`  |                                                                      |
| PATCH  | `/incidents/:id`          | `incidents:write` | `{ title?, description?, severity? }` (status cannot be patched)     |
| POST   | `/incidents/:id/assign`   | `incidents:write` | `{ assigneeId: id or null }`                                         |
| POST   | `/incidents/:id/close`    | `incidents:write` | `{ resolutionNotes }`                                                |
| POST   | `/incidents/:id/feedback` | `feedback:write`  | `{ confirmed, correctedRootCause?, recommendationHelpful?, notes? }` |
| GET    | `/incidents/:id/report`   | `incidents:read`  |                                                                      |

## Approvals

| Method | Path                     | Permission         | Body / query                        |
| ------ | ------------------------ | ------------------ | ----------------------------------- |
| GET    | `/approvals`             | `incidents:read`   | `page, limit, status?, incidentId?` |
| POST   | `/approvals/:id/approve` | `approvals:decide` | `{ note? }`                         |
| POST   | `/approvals/:id/reject`  | `approvals:decide` | `{ reason }` (3 to 1000 chars)      |

## Memory

| Method | Path                                 | Permission    | Body / query                                       |
| ------ | ------------------------------------ | ------------- | -------------------------------------------------- |
| GET    | `/memory`                            | `memory:read` | `page, limit, category?, outcome?, applicationId?` |
| POST   | `/memory/search`                     | `memory:read` | `{ query, category?, topK? }` (AI rate limit)      |
| GET    | `/memory/statistics`                 | `memory:read` |                                                    |
| GET    | `/memory/runbook/:applicationId`     | `memory:read` | `refresh=true` forces a new REFLECT                |
| GET    | `/memory/learning-curve/:incidentId` | `memory:read` |                                                    |
| GET    | `/memory/similar/:incidentId`        | `memory:read` |                                                    |
| GET    | `/memory/:id`                        | `memory:read` |                                                    |

## Analytics

| Method | Path                   | Permission       | Query                        |
| ------ | ---------------------- | ---------------- | ---------------------------- |
| GET    | `/analytics/overview`  | `incidents:read` |                              |
| GET    | `/analytics/incidents` | `incidents:read` | `days` (1 to 90, default 30) |
| GET    | `/analytics/recovery`  | `incidents:read` |                              |

## Audit

| Method | Path            | Permission   | Query                          |
| ------ | --------------- | ------------ | ------------------------------ |
| GET    | `/audit`        | `audit:read` | `page, limit, action?, actor?` |
| GET    | `/audit/verify` | `audit:read` | verifies the hash chain        |

## Security (Admin)

| Method | Path                      | Permission       | Body                                                                                                                                                |
| ------ | ------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/security/status`        | `secrets:manage` | secret metadata only, never values                                                                                                                  |
| PUT    | `/security/secrets/:name` | `secrets:manage` | `{ value }`; `name` is one of `GROQ_API_KEY, HINDSIGHT_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY, DEMO_APP_CONTROL_KEY, SMTP_PASSWORD, WEBHOOK_TOKEN` |
| POST   | `/security/rotate`        | `secrets:manage` | `{ newKid }` matching `kek-[a-z0-9-]{1,40}`                                                                                                         |

## Notifications and configuration

| Method | Path                      | Permission       | Body / query               |
| ------ | ------------------------- | ---------------- | -------------------------- |
| GET    | `/notifications`          | `incidents:read` | `page, limit, unread?`     |
| POST   | `/notifications/read-all` | `incidents:read` |                            |
| POST   | `/notifications/:id/read` | `incidents:read` |                            |
| GET    | `/config`                 | `incidents:read` |                            |
| PUT    | `/config`                 | `config:manage`  | `updateSystemConfigSchema` |
| PATCH  | `/config`                 | `config:manage`  | `updateSystemConfigSchema` |

## Monitoring

| Method | Path                           | Permission       | Body / query                                    |
| ------ | ------------------------------ | ---------------- | ----------------------------------------------- |
| GET    | `/monitoring/metrics`          | `incidents:read` | `applicationId?, from?, to?, limit?` (max 2000) |
| GET    | `/monitoring/health`           | `incidents:read` | counts by status plus per-app status            |
| GET    | `/monitoring/applications/:id` | `incidents:read` | app with last 120 metrics and 100 logs          |
| GET    | `/monitoring/logs`             | `incidents:read` | `applicationId?, limit? (max 500), suspicious?` |

## AI

| Method | Path                            | Permission       | Body                                                                                               |
| ------ | ------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------- |
| GET    | `/ai/status`                    | auth             | provider, memory backend, embedding provider, `memoryMode`                                         |
| PUT    | `/ai/memory-mode`               | `simulation:run` | `{ memoryMode: "ON" or "OFF" }` (audited)                                                          |
| POST   | `/ai/investigate/:incidentId`   | `ai:investigate` | `{ memoryMode? }` default ON (AI rate limit). Drives the lifecycle when the incident is `DETECTED` |
| GET    | `/ai/investigation/:incidentId` | `incidents:read` | latest report                                                                                      |
| GET    | `/ai/compare/:incidentId`       | `incidents:read` | `{ off, on }` reports side by side                                                                 |

## Healing

| Method | Path                           | Permission         | Body                                                                                                     |
| ------ | ------------------------------ | ------------------ | -------------------------------------------------------------------------------------------------------- |
| GET    | `/healing/actions`             | `incidents:read`   | the action registry definitions                                                                          |
| POST   | `/healing/propose/:incidentId` | `approvals:decide` | `{ actionId, reason? }` (audited). Runs the full policy                                                  |
| POST   | `/healing/execute/:actionId`   | `approvals:decide` | `{ incidentId }` (audited). Policy re-runs server-side: executes only if allowed, else requests approval |
| GET    | `/healing/history`             | `incidents:read`   | `page, limit, incidentId?`                                                                               |

`actionId` is one of `RESTART_SERVICE, RETRY_API, ROLLBACK_DEPLOYMENT, RESTORE_CONFIGURATION, WORKER_RECOVERY, SCALE_OR_DROP_CACHE`.

## Simulation

| Method | Path                    | Permission       | Body                                                                                               |
| ------ | ----------------------- | ---------------- | -------------------------------------------------------------------------------------------------- |
| GET    | `/simulation/scenarios` | auth             | fault scenarios                                                                                    |
| POST   | `/simulation/trigger`   | `simulation:run` | `{ scenario, applicationId?, stubborn?, intensity? }` returns 202 (audited, simulation rate limit) |
| POST   | `/simulation/reset`     | `simulation:run` | none (audited)                                                                                     |
| GET    | `/simulation/state`     | `incidents:read` | demo app state                                                                                     |

## Errors

Errors use a common shape produced by `backend/src/middleware/errorHandler.ts` with a stable code (for example `UNAUTHENTICATED`, `RATE_LIMITED`). Unknown `/api` paths return the not-found handler.

## ShopNest control API (not part of `/api`)

Served by `demo-app/src/app.ts` and called only by the backend with HMAC signatures: `GET /control/state`, `GET /control/deployments`, `GET /control/logs`, `POST /control/fault`, `POST /control/restart`, `POST /control/rollback`, `POST /control/config/restore`, `POST /control/worker/restart`, `POST /control/reset`. Storefront: `GET /health`, `/metrics`, `/api/products`, `/api/orders`, `/api/checkout`.
