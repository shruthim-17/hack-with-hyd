# Architecture decision records

## ADR-001: Bundler module resolution + tsup builds

**Context:** NodeNext ESM forces `.js` extensions in every TS import, slowing parallel builders.
**Decision:** All packages use `moduleResolution: "Bundler"`. Node packages run with `tsx` in dev and are bundled with `tsup` for production. `@phoenix/shared` is built to `dist/` (ESM + d.ts) and consumed through its package exports.
**Consequence:** Run `npm run build:shared` after editing `shared/` (root `dev`, `typecheck`, `test` and `build` do it automatically).

## ADR-002: bcryptjs instead of native bcrypt

**Context:** Native `bcrypt` needs a compiler toolchain on Windows and new Node majors.
**Decision:** `bcryptjs` (pure JS, same hash format), cost 12.

## ADR-003: Node 25 locally, Node 22 in Docker

The dev machine runs Node 25; Docker images and CI pin Node 22 LTS as the spec requires. Code avoids APIs newer than Node 22.

## ADR-004: Local MongoDB without replica set

The dev machine runs a standalone MongoDB 8 service and has no Docker. Code must not require multi-document transactions; locks and idempotency use atomic single-document operations (`findOneAndUpdate` with unique indexes). Docker Compose runs Mongo as a single-node replica set.

## ADR-005: Express 5

Express 5 is the current stable major: native async error propagation removes the need for wrapper helpers.
