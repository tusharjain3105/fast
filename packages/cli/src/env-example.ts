// PRD-129 FR4: .env.example, written from env.ts so it cannot drift. It names each key with
// its type and whether it is required, and never a value: not the environment's, not a default.

import type { EnvRow } from "../../core/src/env";

const HEADER = [
  "# The app's environment variables, written by `fast env example` from env.ts.",
  "# Copy this file to .env and fill in the values. Edit env.ts, not this file, then run",
  "# `fast env example` again.",
];

function describeRow(row: EnvRow): string {
  if (row.required) return `${row.type}, required`;
  return row.hasDefault ? `${row.type}, optional (env.ts has a default)` : `${row.type}, optional`;
}

function section(title: string, rows: readonly EnvRow[]): string[] {
  if (rows.length === 0) return [];
  return ["", title, ...rows.flatMap((row) => ["", `# ${describeRow(row)}`, `${row.key}=`])];
}

/** The text of .env.example for these keys. */
export function envExampleText(rows: readonly EnvRow[]): string {
  const lines = [...HEADER];
  if (rows.length === 0) lines.push("", "# env.ts declares no variables yet.");
  lines.push(
    ...section(
      "# Server: read by server code only.",
      rows.filter((row) => Object.is(row.side, "server")),
    ),
    ...section(
      "# Client: inlined into the browser bundle at build. Never put a secret here.",
      rows.filter((row) => Object.is(row.side, "client")),
    ),
  );
  return `${lines.join("\n")}\n`;
}
