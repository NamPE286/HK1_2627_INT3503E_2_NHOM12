# Architecture Decision Records (ADRs)

## ADR-01: 2-Worker Deployment (Modular Monolith Backend + Frontend)
- **Context**: Splitting the backend into multiple Cloudflare Workers with Service Bindings and Queues added operational complexity, cross-Worker deployment ordering, and paid-plan dependencies.
- **Decision**: Consolidate all backend modules (`auth`, `workspaces`, `documents`) into a single **Modular Monolith** Cloudflare Worker (`lexide-backend`) structured strictly as **MVC** (`src/models/` for D1 SQL, `src/views/` for JSON/RFC 9457 serialization, `src/controllers/` for orchestration, `src/routes/` for HTTP routing, `src/validators/` for Zod schemas, `src/middlewares/` for guards/error handling, `src/lib/` for pure utilities), and keep a single static-assets **Frontend** Worker (`lexide-frontend`). No `services/*` microservices, no Service Bindings, no `/internal/v1/*` routes, and no Cloudflare Queues.
- **Consequences**: Simple 2-Worker deployment (`deploy-backend.sh` and `deploy-frontend.sh`), zero network hops between backend modules, and a single unified D1 database (`lexide-backend-db`).

## ADR-02: Stateless RS256 JWT + JWKS Verification & Refresh Rotation
- **Context**: `lexide-backend` issues and verifies access tokens with asymmetric RS256 keys.
- **Decision**: Persist the RS256 keypair in `KV`, expose `/.well-known/jwks.json`, and verify Bearer tokens in-process via `jose`. Refresh tokens are rotated on use with reuse detection revoking the entire token family.
- **Consequences**: Fast edge authentication with strict token lifecycle security.

## ADR-03: Cloudflare Workers + 1 D1 + 1 KV Runtime (No Docker)
- **Context**: The entire stack runs on Cloudflare Workers / Wrangler without Docker.
- **Decision**: `lexide-backend` uses 1 D1 database (`DB` = `lexide-soa-identity-db`), 1 KV namespace (`KV`), and `RATE_LIMITER`. Local dev (`wrangler dev`) and remote deployment share the same `wrangler.jsonc` bindings.
- **Consequences**: Zero Docker dependency and minimal Cloudflare resource footprint.
