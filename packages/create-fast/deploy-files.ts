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
    "# env.ts at startup. .dockerignore keeps every .env file, key and local database out of",
    "# the build, at any depth.",
    ...(releases === null
      ? []
      : [
          "#",
          "# This app installs Fast from local release tarballs (the file: paths in package.json),",
          "# which live outside this folder, so the build is handed them as the fast-releases",
          "# context and puts them at the same path. `bun run upgrade` keeps working: every",
          "# release is in that folder.",
        ]),
    "#",
    "# Autopatch (security.autoPatch with code: true) keeps the patch releases it applies in",
    "# /app/.fast/patches. Mount a volume there so a restarted container re-applies them",
    `# before serving instead of downloading them again: -v ${options.name}-patches:/app/.fast/patches`,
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
    "FROM oven/bun:$BUN_VERSION AS build",
    "WORKDIR /app",
    ...copyReleases,
    "COPY package.json bun.lock ./",
    "RUN bun install --frozen-lockfile",
    "COPY . .",
    "RUN bun node_modules/.bin/fast build",
    "",
    "FROM oven/bun:$BUN_VERSION-slim AS runtime",
    "WORKDIR /app",
    "ENV NODE_ENV=production PORT=3000",
    "# fast start compiles route modules from source, with the compiler and the build's",
    "# dependencies (icon sets among them), so the runtime keeps the whole node_modules.",
    "COPY --from=build /app ./",
    "# .fast/patches exists in the image, so a fresh volume mounted there is the app's user's.",
    "RUN mkdir -p .fast/patches && chown -R bun:bun .fast",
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

/**
 * What `docker build` never sees, at any depth: Docker matches a pattern from the context root
 * only, so a nested `db/app.db` or `sub/.env` needs `**\/`.
 */
export function dockerignoreSource(): string {
  return [
    "# Secrets: environment variables come from `docker run`, never the image.",
    "**/.env",
    "**/.env.*",
    "**/*.pem",
    "**/*.key",
    "# Local databases, such as db/app.db with its users and sessions.",
    "**/*.db",
    "**/*.db-*",
    "**/*.sqlite*",
    "data",
    "# Made inside the image.",
    "**/node_modules",
    ".fast",
    "dist",
    "# Version control, editors and test output.",
    "**/.git",
    "**/.DS_Store",
    ".vscode",
    ".idea",
    "coverage",
    "test-results",
    "playwright-report",
    "Dockerfile",
    ".dockerignore",
    "",
  ].join("\n");
}

// Pinned to a commit, not a movable tag, so a compromised tag cannot change what CI runs.
const CHECKOUT = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1";
const SETUP_BUN = "oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0";

/** .github/workflows/ci.yml: the checks every push and pull request runs. */
export function ciWorkflowSource(options: {
  bunVersion: string;
  releasesDir: string | null;
}): string {
  const releaseNote =
    options.releasesDir === null
      ? []
      : [
          "#",
          "# This app installs Fast from local release tarballs (the file: paths in package.json),",
          "# which a CI runner does not have: `bun install` fails here until @fast/* resolve from",
          "# a registry, or the tarballs are committed and package.json points at them.",
        ];
  return [
    "# Every push and pull request: install, lint, build, type-check, and test once tests exist.",
    ...releaseNote,
    "name: CI",
    "",
    "on:",
    "  push:",
    "  pull_request:",
    "",
    "permissions:",
    "  contents: read",
    "",
    "concurrency:",
    // oxlint-disable-next-line no-template-curly-in-string -- a GitHub Actions expression
    "  group: ci-${{ github.ref }}",
    "  cancel-in-progress: true",
    "",
    "jobs:",
    "  check:",
    "    runs-on: ubuntu-latest",
    "    timeout-minutes: 15",
    "    steps:",
    `      - uses: ${CHECKOUT}`,
    "        with:",
    "          persist-credentials: false",
    `      - uses: ${SETUP_BUN}`,
    "        with:",
    `          bun-version: ${options.bunVersion}`,
    "      - run: bun install --frozen-lockfile",
    "      - run: bun run lint",
    "      # Before the type check: the build writes the route and icon types it reads (.fast/).",
    "      - run: bun run build",
    "      - run: bunx tsc --noEmit",
    "      - name: Test",
    "        run: |",
    "          if git ls-files | grep -Eq '(\\.|_)(test|spec)\\.(ts|tsx|js|jsx)$'; then",
    "            bun test",
    "          else",
    '            echo "No test files yet."',
    "          fi",
    "",
  ].join("\n");
}
