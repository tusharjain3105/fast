// PRD-129: the app's env.ts and the .env.example `fast env example` would write from it.
// Written in code rather than shipped as template files: the db and auth options each add a
// key to the same file. The scaffold tests run `fast env example --check` on every
// combination, so the two cannot drift from the CLI's format.

interface EnvKey {
  key: string;
  comment: string;
  type: string;
}

function keysFor(options: { useDb: boolean; useAuth: boolean }): EnvKey[] {
  const keys: EnvKey[] = [];
  if (options.useDb) {
    keys.push({
      key: "DATABASE_URL",
      comment: "The SQLite file db/index.ts opens. Unset: db/app.db.",
      type: "string",
    });
  }
  if (options.useAuth) {
    keys.push({
      key: "SESSION_SECRET",
      comment:
        "Signs session cookies once the demo login moves to @fast/session. Use a random\n    // value of 32+ characters in production: openssl rand -base64 48",
      type: "string",
    });
  }
  return keys;
}

/** env.ts: the app's environment variables, typed and checked at startup. */
export function envSource(options: { useDb: boolean; useAuth: boolean }): string {
  const keys = keysFor(options);
  const imports = keys.length === 0 ? "defineEnv" : "defineEnv, string";
  const server =
    keys.length === 0
      ? ["  server: {", "    // DATABASE_URL: url(),", "  },"]
      : [
          "  server: {",
          ...keys.flatMap((entry) => [
            `    // ${entry.comment}`,
            `    ${entry.key}: string().optional(),`,
          ]),
          "  },",
        ];
  return [
    `import { ${imports} } from "@fast/core/env";`,
    "",
    "// The app's environment variables. `fast dev` and `fast start` check them before any page",
    "// loads; import `env` from this file instead of reading process.env. `client` keys must",
    "// start with PUBLIC_ and are inlined into the browser bundle; the rest stay on the server.",
    "// After a change, run `bunx fast env example` to update .env.example.",
    "export const env = defineEnv({",
    ...server,
    "  client: {",
    "    // PUBLIC_API_URL: url().optional(),",
    "  },",
    "});",
    "",
  ].join("\n");
}

/** .env.example as `fast env example` writes it for envSource(options). */
export function envExampleSource(options: { useDb: boolean; useAuth: boolean }): string {
  const keys = keysFor(options);
  const lines = [
    "# The app's environment variables, written by `fast env example` from env.ts.",
    "# Copy this file to .env and fill in the values. Edit env.ts, not this file, then run",
    "# `fast env example` again.",
  ];
  if (keys.length === 0) lines.push("", "# env.ts declares no variables yet.");
  else {
    lines.push("", "# Server: read by server code only.");
    for (const entry of keys) lines.push("", `# ${entry.type}, optional`, `${entry.key}=`);
  }
  return `${lines.join("\n")}\n`;
}
