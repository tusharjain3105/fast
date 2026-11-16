// PRD-154 step 4: what a build turn tells Claude. The system prompt adds the build's rules to
// Studio's usual one (same tools, same locked-down permissions); the turn's prompt carries the
// validated plan as JSON, so the description and every answer reach Claude as data.

import type { BuildSpec } from "./build-spec";
import { STUDIO_SYSTEM_PROMPT } from "./claude-argv";
import { DEV_USER_COOKIE } from "./dev-users";
import { SIGN_IN_MODULE } from "./sign-in-scaffold";

export const BUILD_SYSTEM_PROMPT = [
  STUDIO_SYSTEM_PROMPT,
  "This turn builds a whole app from the plan in the prompt, on a git branch Studio made for it,",
  "so be thorough: the person will try every page as each role when you finish.",
  "Studio already created the base app with create-fast's generators (config, security headers,",
  "env.ts, layout, home page, and the SEO, deploy and sign-in options the plan asked for).",
  "Use Fast's tools for the standard parts: create_entity for every entity (a singular camelCase",
  "name; snake_case field names, so the plan's startingPrice is starting_price; a relation is an",
  "integer <entity>_id field), add_route for every page and API route, add_socket for realtime,",
  "add_flow for multi-step flows. Then write the application's",
  "own code yourself: the domain rules in server/*.server.ts, the pages' content and components.",
  "Keep to the plan's entities and routes; do not invent features it does not ask for.",
  "Add bun tests for the domain rules under tests/ (bun:test).",
  "After each create_entity or other schema change, run `bun run db:migrate` so the dev database",
  "has the tables. Before you finish, run `bun run check`, `bun test` and `bun run build`, and",
  "fix what fails until all three pass. The build also fails when server-only code reaches the",
  "browser bundle, which dev does not catch: read which module it names and keep it out of what",
  "pages and components import.",
  "Never add a dependency; use what package.json has (Fast, zod, Bun's built-ins).",
  "When you finish, reply with two or three sentences on what you built, then a line",
  '"Left for you:" followed by one line per placeholder or decision the person still has to make.',
].join(" ");

function authRules(spec: BuildSpec): string[] {
  if (!spec.auth) return [];
  return [
    "## Sign-in and roles",
    `The plan's roles are ${spec.roles.map((r) => `"${r}"`).join(", ")}.`,
    "Studio already created the users table with create_entity (server/users.server.ts): email",
    "(unique), name and role. Keep those three columns; add others only as optional fields.",
    `Studio already wrote the dev sign-in: ${SIGN_IN_MODULE} reads and sets the`,
    `\`${DEV_USER_COOKIE}\` cookie (an email) and works only in the dev server Studio starts; every other`,
    "server refuses it until the app uses @fast/session,",
    "routes/login.tsx signs in by email with it, and tests/sign-in.test.ts proves production",
    "refuses a forged cookie. Keep all three as they are. Make routes/login.tsx's POST look the",
    `user up and refuse an unknown email, and read the signed-in user only through`,
    `signedInEmail() in ${SIGN_IN_MODULE}, on the server (middleware or a helper in server/),`,
    "never by reading the cookie yourself and never from the browser. Guard each page and API",
    "by role on the server.",
    `Studio seeds one dev user per role, \`<role>@studio.invalid\`, and signs its preview in by`,
    "setting the same cookie, so do not rename it or change what it holds.",
    "",
  ];
}

/** The prompt of a build's first turn. */
export function firstBuildPrompt(spec: BuildSpec): string {
  return [
    `Build "${spec.appName}" from this plan. Here is the plan as JSON:`,
    "",
    "```json",
    JSON.stringify(planData(spec), null, 2),
    "```",
    "",
    ...authRules(spec),
    "## Done means",
    "Every route in the plan exists and renders without an error as each role that may see it,",
    "the main flows work end to end, `bun run db:migrate` has applied every migration, and",
    "`bun run check`, `bun test` and `bun run build` pass.",
  ].join("\n");
}

/** The prompt of a later turn on the same branch, after "Ask for changes". */
export function changeBuildPrompt(spec: BuildSpec, request: string | null): string {
  return [
    "The person tried the app and asked for changes. The plan, as it is now, is below: build",
    "what it adds or changes on top of what is already here, keep what still fits, run",
    "`bun run db:migrate` if the schema changed, and run `bun run check`, `bun test` and",
    "`bun run build` again until they pass.",
    ...(request === null || request.trim() === ""
      ? []
      : ["", "What they said:", "```text", request.trim(), "```"]),
    "",
    "```json",
    JSON.stringify(planData(spec), null, 2),
    "```",
    "",
    ...authRules(spec),
  ].join("\n");
}

function planData(spec: BuildSpec): Record<string, unknown> {
  return {
    appName: spec.appName,
    description: spec.description,
    surfaces: spec.surfaces,
    category: spec.category,
    capabilities: spec.capabilities,
    roles: spec.auth ? spec.roles : [],
    payments: spec.payments,
    database: spec.database,
    // Studio made the users table itself, before this turn, so sign-in has a fixed shape.
    entities: spec.auth ? spec.entities.filter((e) => e.name !== "User") : spec.entities,
    ...(spec.auth ? { alreadyCreated: ["User (users table: email, name, role)"] } : {}),
    routes: spec.routes,
    flows: spec.flows,
    decisions: spec.decisions,
    decideLater: spec.later,
    assumptions: spec.assumptions,
  };
}
