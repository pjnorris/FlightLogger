# syntax=docker/dockerfile:1
FROM node:24.11.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:24.11.0-bookworm-slim AS runtime
ARG APP_BUILD=
ARG APP_COMMIT=
ARG APP_BUILT=
ENV APP_BUILD=$APP_BUILD APP_COMMIT=$APP_COMMIT APP_BUILT=$APP_BUILT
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
