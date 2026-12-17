# syntax=docker/dockerfile:1.7
# finanzbear server image: Node server (TypeScript, bundled) plus the built web client.
# The build stage runs on the build machine's platform – its output is plain JavaScript.

ARG NODE_IMAGE=node:26-bookworm-slim

# ---- build ------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY web/package.json web/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/client/package.json packages/client/package.json
COPY apps/server/package.json apps/server/package.json
RUN --mount=type=cache,target=/root/.npm \
    npm ci --no-audit --no-fund --include-workspace-root=false \
      --workspace web --workspace @finanzbear/core --workspace @finanzbear/client --workspace @finanzbear/server
COPY packages/core packages/core
COPY packages/client packages/client
COPY web web
COPY apps/server apps/server
RUN npm run build --workspace web && npm run build --workspace @finanzbear/server

# ---- runtime ----------------------------------------------------------------
FROM ${NODE_IMAGE}
WORKDIR /app
COPY --from=build /src/apps/server/dist dist
COPY --from=build /src/apps/server/migrations migrations
COPY --from=build /src/web/dist web
ENV NODE_ENV=production \
    BIND=0.0.0.0:8080 \
    DATABASE_PATH=/data/finanzbear.db
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["node", "--enable-source-maps", "/app/dist/main.js"]
