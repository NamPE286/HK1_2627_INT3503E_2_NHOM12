# Architecture Decision Records (ADRs) — Week 13 Core

## ADR-01: Service Boundaries & Database-per-Service (Week 13)
- **Context**: Moving from a monolithic app to a Service-Oriented Architecture (SOA) with strict data ownership.
- **Decision**: Split Week-13 core into 3 backend Workers (`gateway`, `identity-service`, `library-service`) plus 1 standalone `frontend` Worker. Each stateful service owns its own Cloudflare D1 database (`lexide-soa-identity-db`, `lexide-soa-library-db`). Distilled rule engine (`rule-engine-service`), `analysis-orchestrator`, and `ai-inference-service` are pinned for Week 14 (`feat/week2-rule-ai-pipeline`).
- **Consequences**: Independent schema evolution, zero cross-service DB joins, and clean separation of public vs internal APIs.

## ADR-02: Stateless RS256 JWT + JWKS Verification & Refresh Rotation
- **Context**: `gateway` needs low-latency authentication without calling `identity-service` on every request.
- **Decision**: `identity-service` signs RS256 JWTs and exposes `/.well-known/jwks.json`. `gateway` caches JWKS in KV and verifies tokens statelessly via `jose`. Refresh tokens are rotated on use with reuse detection.
- **Consequences**: Fast edge authentication; workspace membership is checked via `/internal/v1/workspaces/{workspaceId}/authorize` over Service Binding.

## ADR-03: Cloudflare Workers + D1 + KV + Queues Runtime (No Docker)
- **Context**: All services run on Cloudflare Workers / Wrangler with dedicated `lexide-soa-*` resources.
- **Decision**: Use Wrangler multi-Worker Service Bindings for synchronous S2S calls (`gateway -> identity`, `gateway -> library`) and transactional outbox (`outbox_events` in D1) + Cloudflare Queues for domain events (`workspace.*`, `document.*`).
- **Consequences**: Zero Docker dependency; local multi-Worker dev and remote edge deployment share the exact same `wrangler.jsonc` bindings.
