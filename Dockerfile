# syntax=docker/dockerfile:1

# ---------- builder: install everything and compile all workspaces ----------
FROM node:20-alpine AS builder
WORKDIR /app

# Install deps first (better layer caching) using just the manifests.
COPY package.json package-lock.json ./
COPY packages/ot-core/package.json   packages/ot-core/
COPY packages/protocol/package.json  packages/protocol/
COPY packages/server/package.json    packages/server/
COPY packages/client/package.json    packages/client/
RUN npm ci

# Build ot-core, protocol, server (tsc) and the client (vite).
COPY . .
RUN npm run build

# ---------- runtime: production deps + built artifacts only ----------
FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/ot-core/package.json   packages/ot-core/
COPY packages/protocol/package.json  packages/protocol/
COPY packages/server/package.json    packages/server/
COPY packages/client/package.json    packages/client/
RUN npm ci --omit=dev

COPY --from=builder /app/packages/ot-core/dist   packages/ot-core/dist
COPY --from=builder /app/packages/protocol/dist  packages/protocol/dist
COPY --from=builder /app/packages/server/dist    packages/server/dist
COPY --from=builder /app/packages/client/dist    packages/client/dist

ENV PORT=8080
ENV DATA_DIR=/data
ENV CLIENT_DIR=/app/packages/client/dist
EXPOSE 8080
VOLUME /data

CMD ["node", "packages/server/dist/index.js"]
