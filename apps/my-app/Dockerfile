# syntax=docker/dockerfile:1
#
# Build:  docker build -t my-app .
# Run:    docker run -p 3000:3000 --env-file .env -v my-app-data:/app/data my-app
#
# Environment variables come from `docker run` (-e or --env-file) and are checked against
# env.ts at startup. .dockerignore keeps every .env file, key and local database out of
# the build, at any depth.
#
# Autopatch (security.autoPatch with code: true) keeps the patch releases it applies in
# /app/.fast/patches. Mount a volume there so a restarted container re-applies them
# before serving instead of downloading them again: -v my-app-patches:/app/.fast/patches
#
# The SQLite database is /app/data/app.db (DATABASE_URL). Mount a volume at /app/data
# so it outlives the container, and migrate once before the first start:
#   docker run --rm -v my-app-data:/app/data my-app bun node_modules/.bin/fast db:migrate

ARG BUN_VERSION=1.4.4

FROM oven/bun:$BUN_VERSION AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun node_modules/.bin/fast build

FROM oven/bun:$BUN_VERSION-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000
# fast start compiles route modules from source, with the compiler and the build's
# dependencies (icon sets among them), so the runtime keeps the whole node_modules.
COPY --from=build /app ./
# .fast/patches exists in the image, so a fresh volume mounted there is the app's user's.
RUN mkdir -p .fast/patches && chown -R bun:bun .fast
# The database lives on a volume, writable by the app's user.
ENV DATABASE_URL=/app/data/app.db
RUN mkdir -p /app/data && chown bun:bun /app/data
USER bun
EXPOSE 3000
# server.health in fast.config.ts: 200 while serving, 503 once shutting down.
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT ?? '3000') + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# bun runs the server itself, as PID 1, so docker stop's SIGTERM reaches it.
CMD ["bun", "node_modules/.bin/fast", "start"]
