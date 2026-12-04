# syntax=docker/dockerfile:1
# Vuurtoren daily news writer. Build context: the repo root (see deploy/news/compose.yml),
# because it is part of the pnpm workspace.

# ---- Stage 1: build and prune ----------------------------------------------------------
FROM node:22-slim AS build
RUN npm install -g pnpm@12.21.0 --no-fund --no-audit
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch
COPY . .
RUN pnpm install --frozen-lockfile --offline
RUN pnpm --filter @app/news... build
# The job with its production dependencies (workspace packages come with their dist/).
RUN pnpm --filter @app/news deploy --prod /out

# ---- Stage 2: runtime ------------------------------------------------------------------
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
# Same layout as the repo, so run.js finds the starter list beside it.
COPY --from=build /out/package.json /app/server/news/package.json
COPY --from=build /out/node_modules /app/server/news/node_modules
COPY --from=build /out/dist /app/server/news/dist
COPY content/starter/nl-5000.json /app/content/starter/nl-5000.json
USER node
ENTRYPOINT ["node", "server/news/dist/run.js"]
