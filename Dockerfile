# One file for both services: `target: api` and `target: web` in docker-compose.yml.
FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json api/
COPY web/package.json web/
RUN npm ci

FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
COPY . .
RUN npm run build

FROM node:22-slim AS api-deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY api/package.json api/
COPY web/package.json web/
RUN npm ci --omit=dev --workspace api --include-workspace-root=false

FROM node:22-slim AS api
WORKDIR /app/api
ENV NODE_ENV=production
COPY --from=api-deps /app/node_modules ../node_modules
COPY --from=build /app/api/package.json ./
COPY --from=build /app/api/dist ./dist
USER node
CMD ["node", "dist/server.js"]

FROM node:22-slim AS web
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build /app/web/.next/standalone ./
COPY --from=build /app/web/.next/static ./web/.next/static
USER node
CMD ["node", "web/server.js"]
