FROM oven/bun:1 AS builder

WORKDIR /app

ARG VITE_API_BASE_URL=http://localhost:8000
ARG VITE_FRONTEND_USER_ID=frontend_demo_user
ARG VITE_GOOGLE_MAPS_API_KEY=

ENV VITE_API_BASE_URL=${VITE_API_BASE_URL} \
    VITE_FRONTEND_USER_ID=${VITE_FRONTEND_USER_ID} \
    VITE_GOOGLE_MAPS_API_KEY=${VITE_GOOGLE_MAPS_API_KEY}

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .
RUN bun run build


FROM oven/bun:1-slim AS runner

ENV NODE_ENV=production \
    PORT=3000

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/server.mjs ./server.mjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD bun -e "fetch('http://127.0.0.1:3000').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "run", "server.mjs"]
