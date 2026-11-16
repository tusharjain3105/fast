// PRD-154 step 5 (FR4, FR8 settings part): Project settings. The person adds to the app's
// description (the original is kept); a read-only planning turn of their own `claude` (the same
// locked-down planner as onboarding) proposes only what is new against the app and its plan, and
// Studio drops anything the app has already, so nothing existing is removed. "Plan it with
// Claude" puts the proposal into the plan conversation, and Build it builds only the new part on
// a new branch (build-prompt.ts's Extension). Turning a capability off never deletes code: it
// lists the files that still use it. State lives in Studio's state folder (settings.json).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { readRoutesDirName } from "./app-state";
import type { Extension } from "./build-prompt";
import type { ClaudeAvailability } from "./claude-bridge";
import type { Answer } from "./claude-service";
import type { Onboarding } from "./onboarding";
import { type CurrentApp, redescribePrompt } from "./plan-prompt";
import { type RunningPlanningTurn, runPlanningTurn } from "./planner";
import { readSchema } from "./read-schema";
import { SIGN_IN_MODULE } from "./sign-in-scaffold";
import { statePath, writeStateFile } from "./state-dir";
import { CAPABILITIES, type Capability } from "./ui/onboarding/graph";
import {
  blueprintOf,
  type ClaudePlan,
  type PlanDoc,
  type PlanDocQuestion,
  resolvedOf,
  validatePlan,
  validatePlanDoc,
} from "./ui/onboarding/plan";

export function settingsFile(root: string): string {
  return statePath(root, "settings.json");
}

const ADDITION_MAX = 4_000;
const DEFAULT_TIMEOUT_MS = 10 * 60_000;

export interface Addition {
  text: string;
  at: string;
}

export interface Proposal {
  added: string;
  /** Claude's plan with everything the app already has left out. */
  plan: ClaudePlan;
  /** Entities the app had, which the plan's new ones may relate to. */
  knownEntities: string[];
  /** What Claude proposed that the app has already, so it was left out. */
  skipped: string[];
  costUsd: number | null;
  at: string;
}

export interface Extending {
  added: string;
  baseline: Extension["baseline"];
  signInReady: boolean;
  /** The plan before the proposal went into it, put back by "Back to settings". */
  before: PlanDoc;
  at: string;
}

export interface SettingsDoc {
  version: 1;
  /** The app's first description, kept as it was. */
  original: Addition | null;
  /** What the person added since, once each was built. */
  additions: Addition[];
  status: "idle" | "planning" | "proposed";
  /** The text being planned or proposed. */
  draft: string;
  proposal: Proposal | null;
  error: string | null;
  extending: Extending | null;
  updatedAt: string;
}

export interface CapabilityView {
  id: Capability;
  label: string;
  /** On in the plan, or for an app without one, found in its code. */
  on: boolean;
  /** "plan" when the plan says so; "code" when Studio found it in the files. */
  source: "plan" | "code";
  /** App-relative files that look like they use it. */
  files: string[];
}

export interface SettingsView extends Omit<SettingsDoc, "extending"> {
  extending: { added: string; at: string } | null;
  appName: string;
  /** Planning is possible: Claude Code is ready. */
  claude: ClaudeAvailability["state"] | null;
}

export function emptySettings(now = new Date()): SettingsDoc {
  return {
    version: 1,
    original: null,
    additions: [],
    status: "idle",
    draft: "",
    proposal: null,
    error: null,
    extending: null,
    updatedAt: now.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// What the app has: its plan and its files
// ---------------------------------------------------------------------------

/** "listings", "Listing" and "listing_items" compare by a singular, lowercase key. */
export function entityKey(name: string): string {
  const flat = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (flat.endsWith("ies")) return `${flat.slice(0, -3)}y`;
  if (/(ss|us)$/.test(flat)) return flat;
  if (/(ches|shes|xes|ses)$/.test(flat)) return flat.slice(0, -2);
  return flat.endsWith("s") ? flat.slice(0, -1) : flat;
}

/** A table name from db/index.ts as a plan entity name: "listing_items" is ListingItem. */
export function entityNameOf(table: string): string {
  const parts = table.split(/[_\-\s]+/).filter((p) => p !== "");
  const last = parts.pop() ?? table;
  const singular = entityKey(last) === last.toLowerCase() ? last : singularOf(last);
  return [...parts, singular].map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join("");
}

function singularOf(word: string): string {
  const lower = word.toLowerCase();
  if (lower.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (/(ches|shes|xes|ses)$/.test(lower)) return word.slice(0, -2);
  return lower.endsWith("s") && !/(ss|us)$/.test(lower) ? word.slice(0, -1) : word;
}

/** Params compare by place, not name: /items/[id] and /items/[slug] are one route. */
export function routeKey(path: string): string {
  const trimmed = path.replace(/\/+$/, "") || "/";
  return trimmed.replace(/\[[^\]]*\]/g, "[]").toLowerCase();
}

const SKIPPED_DIRS = new Set(["node_modules", ".fast", ".git", "dist", "build", "public"]);
const SOURCE = /\.(tsx?|jsx?)$/;
const FILE_MAX = 512 * 1024;
const FILES_MAX = 4_000;

/** The app's own source files, app-relative; never packages, build output or Studio's state. */
function sourceFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    if (out.length >= FILES_MAX) return;
    let entries: import("node:fs").Dirent[];
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = rel === "" ? entry.name : `${rel}/${entry.name}`;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name) && !entry.name.startsWith(".")) walk(path);
      } else if (entry.isFile() && SOURCE.test(entry.name) && !entry.name.endsWith(".d.ts")) {
        out.push(path);
      }
    }
  };
  walk("");
  return out.sort();
}

/** Page and API paths from the routes folder's files, in the plan's /a/[id] form. */
export function appRoutePaths(root: string): string[] {
  const dir = readRoutesDirName(root);
  const paths = new Set<string>();
  for (const file of sourceFiles(root)) {
    if (!file.startsWith(`${dir}/`)) continue;
    const segments = file
      .slice(dir.length + 1)
      .replace(SOURCE, "")
      .split("/");
    if (segments.some((s) => s.startsWith("_") || s.startsWith("$"))) continue;
    if (segments.at(-1)?.includes(".")) continue;
    const kept = segments.filter((s) => !/^\(.*\)$/.test(s));
    if (kept.at(-1) === "index") kept.pop();
    paths.add(`/${kept.join("/")}`);
  }
  return [...paths].sort();
}

const USES: Record<Capability, { path?: RegExp; content?: RegExp }> = {
  auth: {
    path: /(^|\/)(login|logout|signup|sign-in|register)(\/|\.)|_middleware\.ts$/,
    content: /@fast\/(session|auth)\b|signedInEmail|server\/sign-in/,
  },
  payments: { path: /payment|checkout|billing/i, content: /from ["']stripe["']|\bstripe\./i },
  search: { path: /search/i, content: /\bfts5\b/i },
  uploads: { path: /upload/i, content: /instanceof File\b|\.arrayBuffer\(\)/ },
  realtime: { content: /export const socket\b|defineSocket\(|new WebSocket\(/ },
  notifications: { path: /notif|mail/i, content: /@fast\/mail|sendMail\(|sendEmail\(/ },
  roles: { content: /\brequireRole\b|\.role\s*(===|!==)|\brole:\s*column\./ },
  i18n: { path: /i18n|locales?\//i, content: /\bi18n\b|\bIntl\.(DisplayNames|PluralRules)\b/ },
  maps: { content: /leaflet|mapbox|maplibre|google\.maps|\blatitude\b/i },
  flows: { path: /(^|\/)flows\/.+\.flow\.ts$/, content: /from ["']@fast\/core\/flow/ },
};

/** Per capability, the app's files that look like they use it. Read only; nothing runs. */
export function capabilityUses(root: string): Record<Capability, string[]> {
  const found = Object.fromEntries(CAPABILITIES.map((c) => [c.id, [] as string[]])) as Record<
    Capability,
    string[]
  >;
  for (const file of sourceFiles(root)) {
    let text: string | null = null;
    for (const capability of CAPABILITIES) {
      const use = USES[capability.id];
      let hit = use.path?.test(file) === true;
      if (!hit && use.content !== undefined) {
        if (text === null) {
          try {
            const full = join(root, file);
            text = statSync(full).size > FILE_MAX ? "" : readFileSync(full, "utf8");
          } catch {
            text = "";
          }
        }
        hit = use.content.test(text);
      }
      if (hit) found[capability.id].push(file);
    }
  }
  return found;
}

function hasPlan(doc: PlanDoc): boolean {
  return doc.status !== "start";
}

/** The app as the re-describe turn and the proposal's filter see it. */
export function currentApp(root: string, doc: PlanDoc, fallbackName: string): CurrentApp {
  const planned = hasPlan(doc);
  const values = resolvedOf(doc).values;
  const blueprint = planned ? blueprintOf(doc) : { entities: [], routes: [], flows: [] };
  const entities = new Map<string, { name: string; fields: string[] }>();
  for (const entity of blueprint.entities) {
    entities.set(entityKey(entity.name), {
      name: entity.name,
      fields: entity.fields.map((f) => f.name),
    });
  }
  for (const entity of readSchema(root).entities) {
    const key = entityKey(entity.name);
    if (entities.has(key)) continue;
    entities.set(key, {
      name: entityNameOf(entity.name),
      fields: entity.fields.filter((f) => !f.primaryKey).map((f) => f.name),
    });
  }
  const routes = new Map<string, string>();
  for (const route of blueprint.routes) routes.set(routeKey(route.path), route.path);
  for (const path of appRoutePaths(root)) {
    if (!routes.has(routeKey(path))) routes.set(routeKey(path), path);
  }
  const uses = capabilityUses(root);
  const capabilities = planned
    ? ((values.capabilities ?? []) as string[])
    : CAPABILITIES.filter((c) => uses[c.id].length > 0).map((c) => c.id);
  return {
    appName: doc.appName ?? fallbackName,
    category: planned ? ((values.category as string | undefined) ?? null) : null,
    surfaces: planned ? ((values.surfaces ?? []) as string[]) : [],
    capabilities,
    entities: [...entities.values()],
    routes: [...routes.values()],
    flows: blueprint.flows.map((f) => f.name),
  };
}

/** Claude's plan without anything the app has: only the new part, and what was left out. */
export function newOnly(
  plan: ClaudePlan,
  current: CurrentApp,
): { plan: ClaudePlan; skipped: string[] } {
  const entityKeys = new Set(current.entities.map((e) => entityKey(e.name)));
  const routeKeys = new Set(current.routes.map(routeKey));
  const flowKeys = new Set(current.flows.map((f) => f.toLowerCase()));
  const skipped: string[] = [];
  const entities = plan.entities.filter((e) => {
    const old = entityKeys.has(entityKey(e.name));
    if (old) skipped.push(`entity ${e.name}`);
    return !old;
  });
  const routes = plan.routes.filter((r) => {
    const old = routeKeys.has(routeKey(r.path));
    if (old) skipped.push(`route ${r.path}`);
    return !old;
  });
  const flows = plan.flows.filter((f) => {
    const old = flowKeys.has(f.name.toLowerCase());
    if (old) skipped.push(`flow ${f.name}`);
    return !old;
  });
  // A relation to an existing entity names it as the app does.
  const existing = new Map(current.entities.map((e) => [entityKey(e.name), e.name]));
  const fixed = entities.map((e) => ({
    ...e,
    relations: e.relations.map((r) => ({
      ...r,
      entity: existing.get(entityKey(r.entity)) ?? r.entity,
    })),
  }));
  return { plan: { ...plan, entities: fixed, routes, flows }, skipped };
}

function unionOf<T>(a: readonly T[], b: readonly T[]): T[] {
  return [...new Set([...a, ...b])];
}

/**
 * The plan with the proposal added: every existing entity, route, flow, answer and question kept,
 * the new ones appended and marked fresh, capabilities and surfaces only ever added, and the
 * added text appended to the description.
 */
export function mergeProposal(doc: PlanDoc, proposal: Proposal, now = new Date()): PlanDoc {
  const next = structuredClone(doc) as PlanDoc;
  const at = now.toISOString();
  const planned = hasPlan(doc);
  const values = resolvedOf(doc).values;
  const lists = structuredClone(
    planned ? blueprintOf(doc) : { entities: [], routes: [], flows: [] },
  );
  const plan = proposal.plan;
  for (const entity of plan.entities) {
    if (!lists.entities.some((e) => entityKey(e.name) === entityKey(entity.name)))
      lists.entities.push(entity);
  }
  for (const route of plan.routes) {
    if (!lists.routes.some((r) => routeKey(r.path) === routeKey(route.path)))
      lists.routes.push(route);
  }
  for (const flow of plan.flows) {
    if (!lists.flows.some((f) => f.name.toLowerCase() === flow.name.toLowerCase()))
      lists.flows.push(flow);
  }
  next.lists = lists;
  const surfaces = unionOf(planned ? ((values.surfaces ?? []) as string[]) : [], plan.surfaces);
  const capabilities = unionOf(
    planned ? ((values.capabilities ?? []) as string[]) : [],
    plan.capabilities,
  );
  next.prefill = {
    ...next.prefill,
    surfaces,
    category: planned ? ((values.category as string | undefined) ?? plan.category) : plan.category,
    capabilities,
    "data.entities": lists.entities.map((e) => e.name),
  };
  // The person's own answers win over pre-fills, so they grow too; none shrinks.
  if (Array.isArray(next.answers.surfaces)) next.answers.surfaces = surfaces;
  if (Array.isArray(next.answers.capabilities)) next.answers.capabilities = capabilities;
  delete next.answers["data.entities"];
  const ids = new Set(next.questions.map((q) => q.id));
  for (const question of plan.questions) {
    let id = question.id;
    for (let n = 2; ids.has(id); n += 1) id = `${question.id}-${n}`;
    ids.add(id);
    const added: PlanDocQuestion = { ...question, id, answer: null };
    next.questions.push(added);
  }
  next.assumptions = unionOf(next.assumptions, plan.assumptions).slice(0, 12);
  next.description = [doc.description.trim(), `Added ${at.slice(0, 10)}: ${proposal.added}`]
    .filter((part) => part !== "")
    .join("\n\n")
    .slice(0, 20_000);
  next.appName ??= plan.appName;
  next.thread.push(
    { role: "user", text: proposal.added, at },
    { role: "claude", text: plan.message, at },
  );
  next.fresh = {
    entities: plan.entities.map((e) => e.name),
    routes: plan.routes.map((r) => r.path),
    flows: plan.flows.map((f) => f.name),
  };
  next.status = "planned";
  next.mode = "describe";
  next.working = false;
  next.pending = [];
  next.note = null;
  next.handoff = null;
  next.revision += 1;
  next.updatedAt = at;
  return next;
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

function isAddition(value: unknown): value is Addition {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.text === "string" &&
    v.text.length <= 20_000 &&
    typeof v.at === "string" &&
    v.at.length <= 40
  );
}

function isNames(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 200 && value.every((v) => typeof v === "string");
}

/** The saved settings when every part is valid; anything else reads as empty. */
export function validateSettings(value: unknown): SettingsDoc | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.version !== 1) return null;
  if (v.original !== null && !isAddition(v.original)) return null;
  if (!Array.isArray(v.additions) || !v.additions.every(isAddition)) return null;
  if (v.status !== "idle" && v.status !== "planning" && v.status !== "proposed") return null;
  if (typeof v.draft !== "string" || v.draft.length > ADDITION_MAX) return null;
  if (v.error !== null && typeof v.error !== "string") return null;
  if (typeof v.updatedAt !== "string") return null;
  if (v.proposal !== null) {
    const p = v.proposal as Record<string, unknown>;
    if (typeof p !== "object" || typeof p.added !== "string" || typeof p.at !== "string")
      return null;
    if (!isNames(p.knownEntities) || !isNames(p.skipped)) return null;
    if (p.costUsd !== null && typeof p.costUsd !== "number") return null;
    const checked = validatePlan(p.plan, { minQuestions: 0, knownEntities: p.knownEntities });
    if (!checked.ok) return null;
  }
  if (v.extending !== null) {
    const e = v.extending as Record<string, unknown>;
    if (typeof e !== "object" || typeof e.added !== "string" || typeof e.at !== "string")
      return null;
    if (typeof e.signInReady !== "boolean" || validatePlanDoc(e.before) === null) return null;
    const b = e.baseline as Record<string, unknown> | null;
    if (
      typeof b !== "object" ||
      b === null ||
      !isNames(b.entities) ||
      !isNames(b.routes) ||
      !isNames(b.flows) ||
      !isNames(b.capabilities)
    ) {
      return null;
    }
  }
  return value as SettingsDoc;
}

export function loadSettings(root: string): SettingsDoc {
  let doc: SettingsDoc | null = null;
  try {
    doc = validateSettings(JSON.parse(readFileSync(settingsFile(root), "utf8")) as unknown);
  } catch {
    doc = null;
  }
  if (doc === null) return emptySettings();
  if (doc.status === "planning") {
    doc.status = "idle";
    doc.error = "Studio stopped while Claude was planning. Your text is kept; propose it again.";
  }
  return doc;
}

// ---------------------------------------------------------------------------
// The service
// ---------------------------------------------------------------------------

export interface SettingsOptions {
  root: string;
  appName(): string;
  onboarding: Onboarding;
  broadcast(message: Record<string, unknown>): void;
  findBin(): string | null;
  availability(): Promise<ClaudeAvailability>;
  /** A build runs or waits to be kept, so the plan is not Settings' to change. */
  buildBusy(): string | null;
  timeoutMs?: number;
}

export interface ProjectSettings {
  view(): SettingsView;
  capabilities(): CapabilityView[];
  propose(text: string): Promise<Answer<object>>;
  discard(): Answer<object>;
  planIt(): Answer<object>;
  back(): Answer<object>;
  /** Turning one off writes the plan's answer and deletes nothing; it lists who still uses it. */
  setCapability(id: string, on: boolean): Answer<{ files: string[]; message: string }>;
  /** What Build it builds while extending, or null for a whole-app build. */
  extension(): Extension | null;
  /** Build it started the extension: the addition is kept and the plan is the build's now. */
  extensionStarted(): void;
  stop(): boolean;
  settled(): Promise<void>;
  shutdown(): void;
}

function fail(status: number, error: string): { ok: false; status: number; error: string } {
  return { ok: false, status, error };
}

function timeoutFromEnv(): number {
  const value = Number(process.env.FAST_STUDIO_PLAN_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_TIMEOUT_MS;
}

export function createProjectSettings(options: SettingsOptions): ProjectSettings {
  const { root, onboarding } = options;
  const timeoutMs = options.timeoutMs ?? timeoutFromEnv();
  let doc = loadSettings(root);
  let current: RunningPlanningTurn | null = null;
  let task: Promise<void> = Promise.resolve();
  let claudeState: ClaudeAvailability["state"] | null = null;

  function view(): SettingsView {
    const { extending, ...rest } = doc;
    const plan = onboarding.plan();
    return {
      ...rest,
      original:
        doc.original ??
        (plan.description === ""
          ? null
          : {
              text: plan.description,
              at: plan.thread.find((e) => e.role === "user")?.at ?? plan.updatedAt,
            }),
      extending: extending === null ? null : { added: extending.added, at: extending.at },
      appName: options.appName(),
      claude: claudeState,
    };
  }

  function persist(): void {
    doc.updatedAt = new Date().toISOString();
    writeStateFile(settingsFile(root), `${JSON.stringify(doc, null, 2)}\n`);
    options.broadcast({ type: "settings", settings: view() });
  }

  function blocked(): string | null {
    if (doc.extending !== null) return "The proposal is in the plan; build it or go back first.";
    return options.buildBusy();
  }

  async function plan(text: string): Promise<void> {
    const found = await options.availability();
    claudeState = found.state;
    const bin = options.findBin();
    if (found.state !== "ready" || bin === null) {
      doc.status = "idle";
      doc.error =
        found.state === "logged-out"
          ? "Claude Code is not signed in, so Studio cannot propose changes. Sign in and try again."
          : "Claude Code is not installed, so Studio cannot propose changes.";
      persist();
      return;
    }
    const before = onboarding.plan();
    const app = currentApp(root, before, options.appName());
    const original = doc.original?.text ?? before.description;
    const knownEntities = app.entities.map((e) => e.name);
    current = runPlanningTurn({
      bin,
      root,
      prompt: redescribePrompt({
        original,
        earlier: doc.additions.map((a) => a.text),
        added: text,
        current: app,
      }),
      minQuestions: 0,
      knownEntities,
      timeoutMs,
    });
    const outcome = await current.done;
    current = null;
    if (doc.status !== "planning") return;
    if (!outcome.ok) {
      doc.status = "idle";
      doc.error = `Claude's proposal could not be used (${outcome.error}). Your text is kept; nothing changed.`;
      persist();
      return;
    }
    const kept = newOnly(outcome.plan, app);
    doc.proposal = {
      added: text,
      plan: kept.plan,
      knownEntities,
      skipped: kept.skipped,
      costUsd: outcome.costUsd,
      at: new Date().toISOString(),
    };
    doc.status = "proposed";
    doc.error = null;
    persist();
  }

  return {
    view,

    capabilities(): CapabilityView[] {
      const plan = onboarding.plan();
      const planned = hasPlan(plan);
      const on = new Set((resolvedOf(plan).values.capabilities ?? []) as string[]);
      const uses = capabilityUses(root);
      return CAPABILITIES.map((c) => ({
        id: c.id,
        label: c.label,
        on: planned ? on.has(c.id) : uses[c.id].length > 0,
        source: planned ? "plan" : "code",
        files: uses[c.id],
      }));
    },

    async propose(text): Promise<Answer<object>> {
      const added = text.trim();
      if (added === "") return fail(400, "Say what changed about the app.");
      if (added.length > ADDITION_MAX)
        return fail(413, "Keep the addition under 4,000 characters.");
      const why = blocked();
      if (why !== null) return fail(409, why);
      if (doc.status === "planning") return fail(409, "Claude is already proposing changes.");
      if (onboarding.plan().working) return fail(409, "Claude is updating the plan.");
      if (doc.original === null && onboarding.plan().description !== "") {
        const first = onboarding.plan();
        doc.original = {
          text: first.description,
          at: first.thread.find((e) => e.role === "user")?.at ?? first.updatedAt,
        };
      }
      doc.status = "planning";
      doc.draft = added;
      doc.proposal = null;
      doc.error = null;
      persist();
      task = task
        .then(() => plan(added))
        .catch((error: unknown) => {
          current = null;
          doc.status = "idle";
          doc.error = `Studio hit an error: ${error instanceof Error ? error.message : String(error)}`;
          persist();
        });
      return { ok: true };
    },

    discard(): Answer<object> {
      if (doc.extending !== null) return fail(409, "Go back from the plan first.");
      if (doc.status === "planning") {
        doc.status = "idle";
        current?.stop();
      }
      doc.proposal = null;
      doc.status = "idle";
      doc.error = null;
      persist();
      return { ok: true };
    },

    planIt(): Answer<object> {
      const proposal = doc.proposal;
      if (proposal === null || doc.status !== "proposed") return fail(409, "Nothing is proposed.");
      const why = blocked();
      if (why !== null) return fail(409, why);
      const before = onboarding.plan();
      if (before.working) return fail(409, "Claude is updating the plan.");
      const app = currentApp(root, before, options.appName());
      const merged = mergeProposal(before, proposal);
      const replaced = onboarding.replace(merged);
      if (!replaced.ok) return replaced;
      doc.extending = {
        added: proposal.added,
        baseline: {
          entities: app.entities.map((e) => e.name),
          routes: app.routes,
          flows: app.flows,
          capabilities: app.capabilities,
        },
        signInReady: existsSync(join(root, SIGN_IN_MODULE)),
        before: structuredClone(before) as PlanDoc,
        at: new Date().toISOString(),
      };
      persist();
      return { ok: true };
    },

    back(): Answer<object> {
      const extending = doc.extending;
      if (extending === null) return fail(409, "No proposal is in the plan.");
      const replaced = onboarding.replace(extending.before);
      if (!replaced.ok) return replaced;
      doc.extending = null;
      persist();
      return { ok: true };
    },

    setCapability(id, on): Answer<{ files: string[]; message: string }> {
      const capability = CAPABILITIES.find((c) => Object.is(c.id, id));
      if (capability === undefined) return fail(404, "No such capability.");
      const why = blocked();
      if (why !== null) return fail(409, why);
      const plan = onboarding.plan();
      const files = capabilityUses(root)[capability.id];
      if (on) {
        return fail(
          409,
          `Turning ${capability.label.toLowerCase()} on writes code: add it to the description above ("we now also need ${capability.label.toLowerCase()}") and Studio plans it with Claude.`,
        );
      }
      if (hasPlan(plan)) {
        const now = (resolvedOf(plan).values.capabilities ?? []) as string[];
        const set = onboarding.setAnswer(
          "capabilities",
          now.filter((c) => c !== capability.id),
        );
        if (!set.ok) return set;
      }
      const message =
        files.length === 0
          ? `${capability.label} is off. No file uses it, and nothing was deleted.`
          : `${capability.label} is off in the plan, and nothing was deleted: ${files.length === 1 ? "this file still uses it" : `these ${files.length} files still use it`}. Remove that code yourself, or ask Claude to, when you are sure.`;
      options.broadcast({ type: "settings", settings: view() });
      return { ok: true, files, message };
    },

    extension(): Extension | null {
      const e = doc.extending;
      return e === null
        ? null
        : { added: e.added, baseline: e.baseline, signInReady: e.signInReady };
    },

    extensionStarted(): void {
      const e = doc.extending;
      if (e === null) return;
      doc.additions.push({ text: e.added, at: new Date().toISOString() });
      doc.extending = null;
      doc.proposal = null;
      doc.draft = "";
      doc.status = "idle";
      persist();
    },

    stop(): boolean {
      if (current === null) return false;
      current.stop();
      return true;
    },

    async settled(): Promise<void> {
      for (;;) {
        const seen = task;
        await seen;
        if (Object.is(seen, task)) return;
      }
    },

    shutdown(): void {
      current?.stop();
    },
  };
}
