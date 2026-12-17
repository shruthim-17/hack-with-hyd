# Known limitations

- **Docker not available on the build machine (Wave 0).** `docker-compose.yml` and Dockerfiles are written but were not run locally; the local stack uses the installed MongoDB service plus `npm run dev`.
- **Local embedding model** (`@xenova/transformers`) is not installed to keep installs small and offline-safe; embeddings use the provider API or the deterministic hashed n-gram fallback.
- **Hindsight not running on the build machine yet.** Without Docker, the self-hosted Hindsight container cannot run locally; until `HINDSIGHT_URL` points at a reachable Hindsight (container or Hindsight Cloud), memory runs in the labelled local-fallback mode.
- **Hindsight data volume path** in `docker-compose.yml` (`/home/hindsight/.pg0`) is taken from the embedded-Postgres default and is unverified; check persistence across `docker compose down/up`.
- **Groq free tier** (≈8k tokens/minute) is too small for Hindsight's own retain calls per the Hindsight docs; use a paid Groq key or another provider for the Hindsight container's LLM.
