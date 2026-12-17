# Phoenix AI: project memory for Claude Code

Full spec: `PHOENIX_AI_MASTER_PROMPT.md` (source of truth). Build plan: Section 22 (parallel waves).

## How we work (speed mode)

- Lead agent orchestrates; builders are the subagents in `.claude/agents/` (source: `claude-setup/agents/`). Launch all subagents of a wave **in one message** so they run in parallel.
- **Demo path first:** "DB failure after deploy" must work end to end before any breadth or polish.
- **Contracts live in `shared/`** (Zod schemas, events, API types, permissions). Only the lead edits `shared/`, root `package.json`, `docker-compose.yml`.
- **File ownership is strict.** Subagents write only in their owned folders (see Section 22.2). No parallel `npm install`; ask the lead.
- Subagents return ≤ 15-line summaries: files, tests + result, missing deps, contract changes, open issues.
- Gate after every wave: `npm run typecheck && npm run lint && npm test && npm run build`. Commit on green.

## Hard rules (never break)

- No mock data in app code; UI data comes from API or Socket.IO.
- Incident becomes RESOLVED only via the verification engine.
- AI only picks an `actionId` from the server's allowed list; backend enforces all policy. No `child_process`/`eval` on dynamic input, no Docker socket.
- Secrets: never plaintext in git, logs, AI prompts, API responses or the browser. Use `SecretVault` (AES-256-GCM envelope) and dotenvx. Never read or print `.env.keys`.
- Telemetry is untrusted: redact, then wrap in `<untrusted_telemetry>` blocks for AI.
- Must run offline with `AI_PROVIDER=fallback`.
- README/docs describe Phoenix as a product; never use the word "hackathon" there.

## Commands (create these in Wave 0)

- `npm run dev`: all services · `npm run build` · `npm run typecheck` · `npm run lint` · `npm test`
- `npm run seed` · `npm run demo:reset` · `npm run demo:run` · `npm run secrets:check`
- `docker compose up --build`

## Stack

React 19 + Vite + TS + Tailwind v4 + shadcn (re-themed) + TanStack Query + Socket.IO + Recharts + Motion · Express + TS + Mongoose + Zod + Socket.IO · Vitest + Supertest + mongodb-memory-server + Playwright.
AI: Groq primary (`openai/gpt-oss-120b`, OpenAI-compatible) · Gemini optional · deterministic fallback. Memory: **Hindsight** (`@vectorize-io/hindsight-client`), one bank per app, retain/recall/reflect; local cosine only as labelled fallback.

## UI

"Ember Console" design: see `DESIGN.md` and Section 15. Tokens only, no raw hex in components.
