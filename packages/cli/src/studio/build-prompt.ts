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
  "name; snake_case field names, so the plan's startingPrice is starting_price; a belongs-to",
  "relation is a reference field <entity>_id naming the entity, created after the entity it",
  "references; a fixed set of values is an enum field), add_route for every page and API route,",
  "add_socket for realtime,",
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

// ---------------------------------------------------------------------------
// PRD-154 step 5: Project settings' re-describe, built on the app as it is
// ---------------------------------------------------------------------------

/** What the app and its plan had before the person added to the description. */
export interface Extension {
  added: string;
  baseline: { entities: string[]; routes: string[]; flows: string[]; capabilities: string[] };
  /** Studio's dev sign-in and users table were there already, so its rules hold. */
  signInReady: boolean;
}

export const EXTEND_SYSTEM_PROMPT = [
  STUDIO_SYSTEM_PROMPT,
  "This turn adds to an app that already exists and works, on a git branch Studio made for it.",
  "Build only what the prompt lists as new, on top of the app as it is. Never remove, rename or",
  "rewrite an existing page, entity, flow, test or behaviour; change existing code only where the",
  "new part has to hook in (a link, a relation, a guard). The whole plan is there as context.",
  "Use Fast's tools for the standard parts: create_entity for every new entity (a singular",
  "camelCase name; snake_case field names; a belongs-to relation is a reference field",
  "<entity>_id naming the entity; a fixed set of values is an enum field), add_route",
  "for every new page and API route, add_socket for realtime, add_flow for multi-step flows. Then",
  "write the new part's own code yourself. Add bun tests for its domain rules under tests/.",
  "After each schema change run `bun run db:migrate`. Before you finish, run `bun run check`,",
  "`bun test` and `bun run build`, and fix what fails until all three pass.",
  "Never add a dependency.",
  "When you finish, reply with two or three sentences on what you added, then a line",
  '"Left for you:" followed by one line per placeholder or decision the person still has to make.',
].join(" ");

/** The new part: what the plan has now that the baseline did not. */
export function newPart(spec: BuildSpec, extension: Extension): Record<string, unknown> {
  const had = extension.baseline;
  return {
    entities: spec.entities.filter((e) => !had.entities.includes(e.name)),
    routes: spec.routes.filter((r) => !had.routes.includes(r.path)),
    flows: spec.flows.filter((f) => !had.flows.includes(f.name)),
    capabilitiesTurnedOn: spec.capabilities.filter((c) => !had.capabilities.includes(c)),
  };
}

/** The prompt of an extension's first turn. */
export function extendBuildPrompt(spec: BuildSpec, extension: Extension): string {
  const turnedOnAuth = spec.auth && !extension.baseline.capabilities.includes("auth");
  return [
    `"${spec.appName}" exists. The person added this to its description:`,
    "",
    "```text",
    extension.added.trim(),
    "```",
    "",
    "Build only this new part, as JSON:",
    "",
    "```json",
    JSON.stringify(newPart(spec, extension), null, 2),
    "```",
    "",
    "The whole plan, for context (everything not listed above exists already, or is not yours to",
    "build now):",
    "",
    "```json",
    JSON.stringify(planData(spec), null, 2),
    "```",
    "",
    ...(extension.signInReady ? authRules(spec) : []),
    ...(turnedOnAuth && !extension.signInReady
      ? ["Sign-in is new to this app: add it with Fast's add_auth tool.", ""]
      : []),
    "## Done means",
    "Every new route exists and renders without an error, the new flows work end to end, every",
    "existing page still renders, `bun run db:migrate` has applied every migration, and",
    "`bun run check`, `bun test` and `bun run build` pass.",
  ].join("\n");
}
