# syntax=docker/dockerfile:1.7
# Two images from one file:
#   docker build -t trendpulse-web .                    (default target: the Next.js server)
#   docker build -t trendpulse-tools --target tools .   (migrations and jobs: migrate, ingest, classify, embed, mcp)
# Debian slim, not Alpine: onnxruntime-node (local embeddings) ships glibc binaries only.

FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS deps
COPY package.json package-lock.json ./
# No GPU execution providers in this image.
ENV ONNXRUNTIME_NODE_INSTALL_CUDA=skip
RUN --mount=type=cache,target=/root/.npm npm ci \
 && rm -rf node_modules/onnxruntime-node/bin/napi-v*/darwin node_modules/onnxruntime-node/bin/napi-v*/win32

FROM deps AS build
COPY . .
RUN npm run build

# Jobs and migrations: full dependencies + source, run with tsx. Example:
#   docker run --rm -e DATABASE_URL=... trendpulse-tools npm run ingest
# (COPY --chown, not RUN chown -R: chown would duplicate node_modules into a second ~1.3 GB layer.)
FROM base AS tools
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node . .
USER node
CMD ["npm", "run", "db:migrate"]

# Web server: Next.js standalone output only (traced dependencies), non-root.
FROM node:22-bookworm-slim AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]
CMD ["node", "server.js"]
