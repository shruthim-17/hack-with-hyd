# Known limitations

- **Frontend is incomplete.** `frontend/src/App.tsx` is still the Wave 0 shell that calls `/api/health`. Login, Register, Overview and Monitoring pages exist in `frontend/src/pages/` but are not routed; Stage Mode, Flight Path, approval UI, Security Center and the memory toggle UI are not built. The demo is driven through the API (see `docs/DEMO.md`).
- **No Mongo transactions on standalone MongoDB.** The local stack uses a standalone instance, so code uses atomic single-document operations (`findOneAndUpdate`, unique indexes, TTL locks). Docker Compose runs a single-node replica set, but the code does not rely on transactions (ADR-004).
- **Hash embeddings in fallback.** With `EMBEDDING_PROVIDER=hash` (default) the local memory fallback uses deterministic hashed n-gram vectors, which are weaker than a real embedding model. `@xenova/transformers` is not installed.
- **Hindsight may be absent.** Without a reachable `HINDSIGHT_URL`, memory runs in the labelled local-fallback mode over the Mongo mirror, and retains are queued for replay.
- **Docker was not run on the build machine.** `docker-compose.yml` and the Dockerfiles are written but unexercised locally.
- **Hindsight data volume path** in `docker-compose.yml` (`/home/hindsight/.pg0`) is taken from the embedded-Postgres default and is unverified; check persistence across `docker compose down/up`.
- **Groq free tier** (about 8k tokens per minute) is too small for Hindsight's own retain calls; use a paid Groq key or another provider for the Hindsight container's LLM.
- **Per-instance state.** Rate limiters and the HMAC nonce cache are in-process; horizontal scaling needs shared stores. Audit-chain writes are serialised in-process only.
- **KEK in an environment variable.** No cloud KMS integration yet.
- **Only the ShopNest demo app has action handlers.** Recovery actions call its signed control API; there are no Kubernetes or cloud handlers.
- **No Postman collection** is shipped yet; `docs/API.md` is the reference.
