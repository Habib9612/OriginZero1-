# OriginZero Node.js application
# Multi-stage build for smaller production image

# ─── Build stage ───────────────────────────────────────────────────────────────
FROM node:22-slim AS builder

WORKDIR /app

# Install dependencies first (better layer caching)
COPY package.json bun.lock* package-lock.json* ./ 
RUN npm install --ignore-scripts

# Copy source
COPY . .

# Build frontend assets
RUN npm run build

# ─── Production stage ──────────────────────────────────────────────────────────
FROM node:22-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

# Create non-root user
RUN groupadd --system --gid 1001 originzero \
 && useradd --system --uid 1001 --gid originzero originzero

# Copy only what is needed at runtime
COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY --from=builder /app/public ./public
COPY --from=builder /app/server/db/postgresSchema.sql ./server/db/postgresSchema.sql
COPY --from=builder /app/server/db/migrations ./server/db/migrations

# Install lightweight headless Chromium shell + OS dependencies for LIVE fallback
# Note: LIVE automatically disables gracefully if container memory < ORIGINZERO_LIVE_MIN_MEMORY_MB (512 MB).
RUN npx playwright-core install chromium-headless-shell --with-deps \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /app/data /ms-playwright \
 && chown -R originzero:originzero /app /ms-playwright

USER originzero

EXPOSE 3000

# Healthcheck for orchestrators
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist-server/server.mjs"]
