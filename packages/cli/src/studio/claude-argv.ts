// PRD-154 step 2: the command line Studio runs the user's own `claude` with, one per turn.
// Headless print mode never asks: what is not allowed here is denied (dontAsk), so a turn can
// read and edit the app (not its git, package or secret files), call Fast's MCP tools and run
// its checks, and nothing else.

import { STUDIO_TOOL_NAMES } from "./mcp-tools";
import { PLAN_JSON_SCHEMA } from "./ui/onboarding/plan";

/**
 * The only shell commands a Studio turn may run: the app's checks, tests, build, migrations and
 * types. Each runs a package.json script the turn cannot edit.
 */
export const STUDIO_BASH_COMMANDS = [
  "bun run check",
  "bun run test",
  "bun test",
  "bun run build",
  "bun run db:migrate",
  "bunx tsc --noEmit",
  "bun run types",
] as const;

export const STUDIO_SYSTEM_PROMPT = [
  "You are building a Fast app inside Fast Studio. Fast is a web framework on Bun with",
  "fine-grained reactivity: components run once and only the DOM that reads a changed signal",
  "updates. The working directory is the app.",
  "Prefer Fast's MCP tools (mcp__fast__*) for standard plumbing: create_entity for data models,",
  "add_route for pages, API routes, layouts and middleware, add_auth, add_socket, add_flow,",
  "add_seo and add_deploy. Read the live app with list_routes, read_schema, read_config,",
  "last_error, recent_requests and trace before guessing. Write the app's own code (components,",
  "domain rules, UI) yourself with Edit and Write.",
  "After a change, run the checks: `bun run check` when package.json defines it, otherwise",
  "`bun run types` then `bunx tsc --noEmit`, and `bun test` when the app has tests. Fix what fails.",
  "`bun run db:migrate` applies the migrations in db/migrations (create_entity writes one) to",
  "the dev database, and `bun run build` makes the production build, which also checks that no",
  "server-only module reaches the browser bundle.",
  "Only those commands can run here, exactly as written; there is no git and no other shell.",
  "You cannot edit package.json, lockfiles, bunfig.toml, .env files, .gitignore, CLAUDE.md,",
  ".git, .claude or Studio's and the dev server's state under .fast: when the app needs a",
  "dependency, say which and ask the user to add it.",
  "Studio makes a git",
  "checkpoint before each turn, so the user can undo it.",
  "Keep replies short: say what changed and what to look at in the running app.",
].join(" ");

export function studioAllowedTools(): string[] {
  // Exact commands only: a prefix rule would let any argument through.
  const bash = STUDIO_BASH_COMMANDS.map((command) => `Bash(${command})`);
  return [
    // Relative rules are the working directory, the app. An Edit rule covers Write too.
    "Read(./**)",
    "Edit(./**)",
    "Glob",
    "Grep",
    ...STUDIO_TOOL_NAMES.map((name) => `mcp__fast__${name}`),
    ...bash,
  ];
}

// At the app's root and in any folder below it.
const ENV_FILES = [".env*", "**/.env*"];

/**
 * Paths Claude may not edit inside the app, because a change there runs code outside the turn
 * (git config and hooks, Claude's own settings, packages and their scripts) or holds secrets;
 * and Studio's own state, which it may not read either. A deny wins over any allow. The rest of
 * .fast is the app's generated output (the build in .fast/dist, route and icon types), which
 * `bun run build` must write; the dev server runs the app's own code anyway.
 */
const NO_EDIT = [
  ".git/**",
  ".claude/**",
  ".fast/studio/**",
  "node_modules/**",
  "package.json",
  "bun.lock",
  "bunfig.toml",
  ".npmrc",
  ".gitattributes",
  ...ENV_FILES,
  // What a later Claude session reads as instructions, and what decides what git ignores.
  "CLAUDE.md",
  "**/CLAUDE.md",
  ".gitignore",
  "**/.gitignore",
  // State the dev server loads and trusts: pinned flow versions, flow runs, caught mail.
  ".fast/flows-versions/**",
  ".fast/flows.db*",
  ".fast/dev-mail*",
  ".fast/dev-mail*/**",
];
const NO_READ = [".fast/studio/**", ...ENV_FILES];

/** Rules for Claude's own tools: --disallowedTools. */
export function studioDeniedTools(): string[] {
  return [...NO_EDIT.map((path) => `Edit(${path})`), ...NO_READ.map((path) => `Read(${path})`)];
}

/**
 * The settings' deny list. Claude Code also turns these Read and Edit rules into the sandbox's
 * read and write denies, so the .env reads stay out of it: Bun loads .env into every command it
 * runs, and the build reads it for client keys. Claude's Read, Grep and Bash path checks still
 * refuse .env through --disallowedTools, and nothing, sandboxed or not, may write it.
 */
export function studioSettingsDenies(): string[] {
  const envReads = new Set(ENV_FILES.map((path) => `Read(${path})`));
  return studioDeniedTools().filter((rule) => !envReads.has(rule));
}

/**
 * The only settings a Studio turn loads (user, project and local settings are not read, so an
 * app's .claude/settings*.json, or one Claude writes, can never widen this or add a hook).
 */
export function studioSettings(readable: readonly string[] = []): Record<string, unknown> {
  return {
    disableAllHooks: true,
    // The check and test commands run code Claude wrote (a test file), so they run in Claude
    // Code's sandbox (Seatbelt on macOS): no network, writes only in the app, and Edit deny
    // rules merged into the sandbox's write denies. Without a sandbox the turn fails rather
    // than run unsandboxed, and an allowed command is still only one of the list above.
    sandbox: {
      enabled: true,
      autoAllowBashIfSandboxed: false,
      allowUnsandboxedCommands: false,
      failIfUnavailable: true,
      network: { allowedDomains: [] },
      // The bun that runs the checks lives outside the app; its folder must be readable.
      ...(readable.length === 0 ? {} : { filesystem: { allowRead: [...readable] } }),
    },
    permissions: {
      defaultMode: "dontAsk",
      deny: studioSettingsDenies(),
      blockReadsOutsideWorkingDirectories: true,
      blockWritesOutsideWorkingDirectories: true,
      disableBypassPermissionsMode: "disable",
    },
  };
}

export interface ClaudeArgvOptions {
  bin: string;
  /** Absolute path of `.fast/studio/mcp.json`. */
  mcpConfig: string;
  /** The thread's Claude session. */
  sessionId: string;
  /** False for a thread's first turn: the session is created with this id. */
  resume: boolean;
  /** Folders outside the app that sandboxed commands may read: the bun install. */
  readable?: readonly string[];
  /** Appended to Claude Code's own; STUDIO_SYSTEM_PROMPT by default. A build adds its rules. */
  systemPrompt?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The argv of one turn. The prompt is not in it: it goes on stdin, so no prompt reads as a flag. */
export function buildClaudeArgv(options: ClaudeArgvOptions): string[] {
  if (!UUID.test(options.sessionId)) throw new Error("A Claude session id is a UUID.");
  return [
    options.bin,
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--mcp-config",
    options.mcpConfig,
    // Only Fast's server: the user's other MCP servers would be denied anyway, and each one
    // slows the start of every turn.
    "--strict-mcp-config",
    "--permission-mode",
    "dontAsk",
    // CLAUDE_CODE_SUBPROCESS_ENV_SCRUB makes Claude Code force the mode back to default; with no
    // one to answer, anything that would prompt is denied either way.
    "--permission-prompts",
    "none",
    // An empty list: no user, project or local settings; Studio's own come from --settings.
    "--setting-sources",
    "",
    "--settings",
    JSON.stringify(studioSettings(options.readable ?? [])),
    ...(options.resume ? ["--resume", options.sessionId] : ["--session-id", options.sessionId]),
    "--allowedTools",
    ...studioAllowedTools(),
    "--disallowedTools",
    ...studioDeniedTools(),
    "--append-system-prompt",
    options.systemPrompt ?? STUDIO_SYSTEM_PROMPT,
  ];
}

// ---------------------------------------------------------------------------
// PRD-154 step 3: the describe-first planning turn. It only reads: the folder is empty or holds
// the user's attachments, and its answer is one JSON plan, so it needs no MCP server, no shell,
// no writes and no web. Each turn is self-contained (no session kept).
// ---------------------------------------------------------------------------

/** The only built-in tools a planning turn has, for reading an attached sketch or spec. */
export const PLANNING_TOOLS = ["Read", "Glob", "Grep"] as const;

export const PLANNING_SYSTEM_PROMPT = [
  "You are planning a new web app in Fast Studio, before any code exists. Fast is a web",
  "framework on Bun; Studio builds the app later from your plan with Fast's generators and",
  "Claude. Your only output is the plan, in the JSON schema you were given. Do not write, edit",
  "or run anything, and do not fetch URLs: you can only read files the user attached, under",
  ".fast/attachments. Ask only questions whose answer changes the design of this particular",
  "app (for an auction marketplace: auction style, late bids, authenticity, fees, disputes).",
  "Never ask what Studio already has defaults for: sign-in methods, database, theme, deploy.",
  "Assume sensible answers for everything else and list them in assumptions. Keep entities to",
  "what the first version needs, with real fields; give every route a surface the plan has.",
].join(" ");

const PLANNING_DENIED = [
  "Bash",
  "Edit",
  "Write",
  "NotebookEdit",
  "WebFetch",
  "WebSearch",
  "Task",
  "Read(.fast/studio/**)",
  "Read(.env*)",
];

export function planningDeniedTools(): string[] {
  return [...PLANNING_DENIED];
}

export function planningSettings(): Record<string, unknown> {
  return {
    disableAllHooks: true,
    permissions: {
      defaultMode: "dontAsk",
      deny: planningDeniedTools(),
      blockReadsOutsideWorkingDirectories: true,
      blockWritesOutsideWorkingDirectories: true,
      disableBypassPermissionsMode: "disable",
    },
  };
}

export interface PlanningArgvOptions {
  bin: string;
}

/** The argv of one planning turn. The description goes on stdin, never on the command line. */
export function buildPlanningArgv(options: PlanningArgvOptions): string[] {
  return [
    options.bin,
    "-p",
    "--output-format",
    "json",
    "--json-schema",
    JSON.stringify(PLAN_JSON_SCHEMA),
    // Only these built-in tools exist in the turn at all; the allow and deny lists below are a
    // second fence around the same set.
    "--tools",
    PLANNING_TOOLS.join(","),
    "--strict-mcp-config",
    "--permission-mode",
    "dontAsk",
    "--permission-prompts",
    "none",
    "--setting-sources",
    "",
    "--settings",
    JSON.stringify(planningSettings()),
    "--no-session-persistence",
    "--disable-slash-commands",
    "--allowedTools",
    "Read(./**)",
    "Glob",
    "Grep",
    "--disallowedTools",
    ...planningDeniedTools(),
    "--append-system-prompt",
    PLANNING_SYSTEM_PROMPT,
  ];
}
