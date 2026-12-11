# syntax=docker/dockerfile:1.7
# One image, every role: SRM_ROLE=all | mcp | console | portal | worker

ARG NODE_IMAGE=node:24.11-bookworm-slim@sha256:48abc13a19400ca3985071e287bd405a1d99306770eb81d61202fb6b65cf0b57
FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
# Optional extra CA for TLS-intercepting corporate proxies (public certificate, not a secret):
#   docker build --build-arg EXTRA_CA_PEM_B64="$(base64 -w0 proxy-ca.crt)" .
ARG EXTRA_CA_PEM_B64=""
RUN if [ -n "$EXTRA_CA_PEM_B64" ]; then echo "$EXTRA_CA_PEM_B64" | base64 -d > /etc/extra-ca.pem; fi; \
    [ -s /etc/extra-ca.pem ] && export NODE_EXTRA_CA_CERTS=/etc/extra-ca.pem; \
    npm install -g pnpm@10.28.0 && pnpm config set store-dir /pnpm/store
WORKDIR /repo

# ---- dependencies (cached unless a manifest changes) ----
FROM base AS deps
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/server/package.json apps/server/
COPY apps/mcp-ui/package.json apps/mcp-ui/
COPY apps/console/package.json apps/console/
COPY apps/portal/package.json apps/portal/
COPY packages/db/package.json packages/db/
COPY packages/shared/package.json packages/shared/
COPY packages/ui/package.json packages/ui/
RUN [ -s /etc/extra-ca.pem ] && export NODE_EXTRA_CA_CERTS=/etc/extra-ca.pem; \
    pnpm install --frozen-lockfile

# ---- build server bundle + MCP App views + console/portal SPAs ----
FROM deps AS build
COPY . .
RUN pnpm --filter @zaidentia/server --filter @zaidentia/mcp-ui --filter @zaidentia/console --filter @zaidentia/portal run build
RUN [ -s /etc/extra-ca.pem ] && export NODE_EXTRA_CA_CERTS=/etc/extra-ca.pem; \
    pnpm --filter @zaidentia/server deploy --prod --legacy /out

# ---- runtime ----
FROM ${NODE_IMAGE} AS runtime
ARG APP_VERSION=dev
ENV NODE_ENV=production \
    APP_VERSION=${APP_VERSION} \
    PORT=3000 \
    STATIC_ROOT=/app/static \
    MIGRATIONS_DIR=/app/migrations
WORKDIR /app
COPY --from=build /out/package.json ./package.json
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /repo/apps/server/dist ./dist
COPY --from=build /repo/packages/db/drizzle ./migrations
COPY --from=build /repo/apps/mcp-ui/dist ./static/mcp-ui
COPY --from=build /repo/apps/console/dist ./static/console
COPY --from=build /repo/apps/portal/dist ./static/portal
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--enable-source-maps", "dist/main.js"]
