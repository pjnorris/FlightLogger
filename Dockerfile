# syntax=docker/dockerfile:1
FROM node:24.11.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build
# The version (yyyy.mm.dd.x) comes from git history. Optional: without a .git folder in the build the app shows "dev".
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/* && git config --global --add safe.directory /app
COPY .gi[t] ./.git/
COPY scripts/writeVersion.mjs ./scripts/writeVersion.mjs
RUN node scripts/writeVersion.mjs

FROM node:24.11.0-bookworm-slim AS runtime
ENV NODE_ENV=production PORT=3000 DB_PATH=/data/flightlogger.db TZ=Europe/London
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY public ./public
COPY seed ./seed
RUN mkdir -p /data /backups && chown node:node /data /backups
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
