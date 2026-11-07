// PRD-130: the deployment files "Add deployment files (Dockerfile, CI)?" writes. Written in code
// rather than shipped as template files: they name the Bun version the app was created with,
// and where a release-installed app's Fast tarballs live.

import { dirname } from "node:path";

import type { Release } from "./releases";

export const HEALTH_PATH = "/healthz";
export const HEALTH_COMMENT =
  "// 200 while serving, 503 once shutting down; the Dockerfile's HEALTHCHECK polls it.";

/** The folder holding every local release, which a release-installed app's file: deps name. */
export function releasesDir(release: Release | null): string | null {
  const tarball = Object.values(release?.tarballs ?? {})[0];
  return tarball === undefined ? null : dirname(dirname(tarball));
}

export interface DockerfileOptions {
  name: string;
  bunVersion: string;
  useDb: boolean;
  /** Set for an app installed from local release tarballs, which the build has to be given. */
  releasesDir: string | null;
}

// Exits 0 only for a 2xx from the health route; the slim image has no curl, so bun asks.
function healthcheckScript(): string {
  return (
    `fetch('http://127.0.0.1:' + (process.env.PORT ?? '3000') + '${HEALTH_PATH}')` +
    ".then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
  );
}

export function dockerfileSource(options: DockerfileOptions): string {
  const releases = options.releasesDir;
  const buildCommand =
    releases === null
      ? `docker build -t ${options.name} .`
      : `docker build --build-context fast-releases=${releases} -t ${options.name} .`;
  const runCommand = options.useDb
    ? `docker run -p 3000:3000 --env-file .env -v ${options.name}-data:/app/data ${options.name}`
    : `docker run -p 3000:3000 --env-file .env ${options.name}`;
  const header = [
    "# syntax=docker/dockerfile:1",
    "#",
    `# Build:  ${buildCommand}`,
    `# Run:    ${runCommand}`,
    "#",
    "# Environment variables come from `docker run` (-e or --env-file) and are checked against",
    "# env.ts at startup. Nothing from .env enters the image: .dockerignore leaves it out.",
    ...(releases === null
      ? []
      : [
          "#",
          "# This app installs Fast from local release tarballs (the file: paths in package.json),",
          "# which live outside this folder, so the build is handed them as the fast-releases",
          "# context and puts them at the same path. `bun run upgrade` keeps working: every",
          "# release is in that folder.",
        ]),
    ...(options.useDb
      ? [
          "#",
          "# The SQLite database is /app/data/app.db (DATABASE_URL). Mount a volume at /app/data",
          "# so it outlives the container, and migrate once before the first start:",
          `#   docker run --rm -v ${options.name}-data:/app/data ${options.name} bun node_modules/.bin/fast db:migrate`,
        ]
      : []),
  ];
  const copyReleases = releases === null ? [] : [`COPY --from=fast-releases . ${releases}/`];
  const dbRuntime = options.useDb
    ? [
        "# The database lives on a volume, writable by the app's user.",
        "ENV DATABASE_URL=/app/data/app.db",
        "RUN mkdir -p /app/data && chown bun:bun /app/data",
      ]
    : [];
  const lines = [
    ...header,
    "",
    `ARG BUN_VERSION=${options.bunVersion}`,
    "",
    "# Every dependency, for the build.",
    "FROM oven/bun:${BUN_VERSION} AS deps",
    "WORKDIR /app",
    ...copyReleases,
    "COPY package.json bun.lock ./",
    "RUN bun install --frozen-lockfile",
    "",
    "# Only what the server runs on.",
    "FROM oven/bun:${BUN_VERSION} AS prod-deps",
    "WORKDIR /app",
    ...copyReleases,
    "COPY package.json bun.lock ./",
    "RUN bun install --frozen-lockfile --production",
    "",
    "FROM deps AS build",
    "COPY . .",
    "RUN bun node_modules/.bin/fast build",
    "",
    "FROM oven/bun:${BUN_VERSION}-slim AS runtime",
    "WORKDIR /app",
    "ENV NODE_ENV=production PORT=3000",
    "COPY --from=prod-deps /app/node_modules ./node_modules",
    "COPY . .",
    "COPY --from=build --chown=bun:bun /app/.fast ./.fast",
    ...dbRuntime,
    "USER bun",
    "EXPOSE 3000",
    "# server.health in fast.config.ts: 200 while serving, 503 once shutting down.",
    "HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \\",
    `  CMD ["bun", "-e", ${JSON.stringify(healthcheckScript())}]`,
    "# bun runs the server itself, as PID 1, so docker stop's SIGTERM reaches it.",
    'CMD ["bun", "node_modules/.bin/fast", "start"]',
    "",
  ];
  return lines.join("\n");
}

/** What `docker build` never sees: secrets, local state and what the build makes itself. */
export function dockerignoreSource(): string {
  return [
    "# Secrets: environment variables come from `docker run`, never the image.",
    ".env",
    ".env.*",
    "# Made inside the image.",
    "node_modules",
    ".fast",
    "dist",
    "# Local state.",
    ".git",
    "*.db",
    "*.db-*",
    "data",
    "Dockerfile",
    ".dockerignore",
    "",
  ].join("\n");
}
