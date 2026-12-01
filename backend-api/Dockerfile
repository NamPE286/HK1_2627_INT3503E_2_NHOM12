# Build context: repository root (cần docs/api-design/open-api.yaml cho Swagger UI)
FROM oven/bun:1.4 AS deps
WORKDIR /app/backend-api
COPY backend-api/package.json ./
RUN bun install --production

FROM oven/bun:1.4 AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /app/backend-api/node_modules ./backend-api/node_modules
COPY backend-api/ ./backend-api/
COPY docs/api-design/open-api.yaml ./docs/api-design/open-api.yaml
USER bun
WORKDIR /app/backend-api
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD bun -e "fetch('http://localhost:8000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "bun src/db/migrate.ts && bun src/index.ts"]
