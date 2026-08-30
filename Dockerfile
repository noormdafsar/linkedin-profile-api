# ── build ────────────────────────────────────────────────────────────────
FROM node:22-alpine AS build
WORKDIR /app

# Install with the lockfile so the build is reproducible, dev deps included
# because TypeScript compilation needs them.
COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build:api

# The UI is a separate workspace with its own lockfile, built after the API so
# a UI change does not invalidate the API layer's cache.
COPY ui/package*.json ./ui/
RUN npm --prefix ui ci
COPY ui ./ui
RUN npm --prefix ui run build

# Drop dev dependencies from the tree we are about to copy forward.
RUN npm prune --omit=dev

# ── runtime ──────────────────────────────────────────────────────────────
FROM node:22-alpine AS runtime
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

# tini reaps zombies and forwards SIGTERM, so the graceful shutdown in
# src/index.ts actually runs when the platform stops the container.
RUN apk add --no-cache tini

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/ui/dist ./ui/dist
COPY package.json ./
COPY public ./public

# Never run as root.
USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/index.js"]
