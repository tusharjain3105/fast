// PRD-154 FR6: the plan a describe-first planning turn returns, its fixed JSON schema (passed to
// `claude --json-schema`), a strict validator, and the onboarding document Studio keeps in
// .fast/studio/plan.json. Shared by the server and the browser, so it imports nothing at runtime
// but the graph.

import { entityNameProblem, fieldNameProblem, parseRoutePath } from "../code-names";
import {
  answerIssues,
  type Answers,
  blueprintFromAnswers,
  CAPABILITIES,
  type Capability,
  CATEGORIES,
  type Category,
  normalizeAnswer,
  resolveAnswers,
  type Resolved,
  type Surface,
  SURFACES,
} from "./graph";

export const FIELD_TYPES = ["text", "integer", "real", "boolean", "date"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const RELATION_KINDS = ["belongs-to", "has-many", "many-to-many"] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];
export const ROUTE_KINDS = ["page", "api"] as const;

export interface PlanField {
  name: string;
  type: FieldType;
  required: boolean;
}

export interface PlanEntity {
  name: string;
  fields: PlanField[];
  relations: { kind: RelationKind; entity: string }[];
}

export interface PlanRoute {
  path: string;
  kind: "page" | "api";
  surface: Surface;
  purpose: string;
}

export interface PlanFlow {
  name: string;
  purpose: string;
  steps: string[];
}

export interface PlanQuestion {
  id: string;
  question: string;
  why: string;
  options: { id: string; label: string }[];
  recommended: string;
}

export interface Blueprint {
  entities: PlanEntity[];
  routes: PlanRoute[];
  flows: PlanFlow[];
}

export interface ClaudePlan extends Blueprint {
  appName: string;
  message: string;
  surfaces: Surface[];
  category: Category;
  capabilities: Capability[];
  questions: PlanQuestion[];
  assumptions: string[];
}

// ---------------------------------------------------------------------------
// The JSON schema, for --json-schema
// ---------------------------------------------------------------------------

type Schema = Record<string, unknown>;

function closed(properties: Record<string, Schema>, description?: string): Schema {
  return {
    type: "object",
    ...(description === undefined ? {} : { description }),
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

function text(description: string): Schema {
  return { type: "string", description };
}

function array(items: Schema, description: string): Schema {
  return { type: "array", description, items };
}

const SURFACE_IDS = SURFACES.map((s) => s.id);
const CATEGORY_IDS = CATEGORIES.map((c) => c.id);
const CAPABILITY_IDS = CAPABILITIES.map((c) => c.id);

export const PLAN_JSON_SCHEMA = closed({
  appName: text("A short, memorable product name for the app, one or two words."),
  message: text(
    "To the user, 1 to 3 sentences: what you understood (first turn) or what you changed (later turns), and the assumptions that matter most. Plain text.",
  ),
  surfaces: array(
    { type: "string", enum: SURFACE_IDS },
    "Every part the app has: public (pages anyone opens, SEO), app (signed in), admin, api (public API).",
  ),
  category: { type: "string", enum: CATEGORY_IDS, description: "The closest of the 14 kinds." },
  capabilities: array(
    { type: "string", enum: CAPABILITY_IDS },
    "Built-in capabilities the app needs.",
  ),
  entities: array(
    closed({
      name: text("PascalCase singular, e.g. Listing."),
      fields: array(
        closed({
          name: text("camelCase, e.g. startingPrice. No id or timestamps: those are automatic."),
          type: { type: "string", enum: [...FIELD_TYPES] },
          required: { type: "boolean" },
        }),
        "The entity's own fields.",
      ),
      relations: array(
        closed({
          kind: { type: "string", enum: [...RELATION_KINDS] },
          entity: text("Another entity's name from this plan."),
        }),
        "Relations to other entities in this plan.",
      ),
    }),
    "The data the app keeps, 3 to 12 entities.",
  ),
  routes: array(
    closed({
      path: text("Starts with /. Params in brackets, e.g. /listings/[id]."),
      kind: { type: "string", enum: [...ROUTE_KINDS] },
      surface: { type: "string", enum: SURFACE_IDS, description: "One of the plan's surfaces." },
      purpose: text("What the page or endpoint is for, a few words."),
    }),
    "Pages and API routes, grouped by surface by Studio.",
  ),
  flows: array(
    closed({
      name: text("e.g. List an item."),
      purpose: text("One sentence."),
      steps: array({ type: "string" }, "Steps in order, a few words each."),
    }),
    "Multi-step flows (checkout, onboarding, listing an item).",
  ),
  questions: array(
    closed({
      id: text("kebab-case, stable across turns."),
      question: text("A question whose answer changes the design."),
      why: text("What it changes, one sentence."),
      options: array(
        closed({ id: text("kebab-case."), label: text("A short answer.") }),
        "2 to 5 options.",
      ),
      recommended: text("The id of the recommended option."),
    }),
    "Domain questions still open: 2 to 7 on the first turn, only the unanswered or new ones later.",
  ),
  assumptions: array({ type: "string" }, "What you assumed and the user may want to change."),
}) as Schema & { type: "object"; required: string[]; additionalProperties: false };

// ---------------------------------------------------------------------------
// Validation: strict, with the path of every problem
// ---------------------------------------------------------------------------

export type Validated<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const LIMITS = {
  appName: 60,
  message: 2000,
  name: 60,
  purpose: 300,
  question: 300,
  why: 400,
  label: 160,
  assumption: 400,
  step: 160,
  id: 60,
};

const PASCAL = /^[A-Z][A-Za-z0-9]*$/;
const CAMEL = /^[a-z][A-Za-z0-9]*$/;
const KEBAB = /^[a-z0-9][a-z0-9-]*$/;

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface Walker {
  errors: string[];
}

/** The object's fields by name, or null after reporting why it is not one. */
function fieldsOf(w: Walker, value: unknown, path: string, keys: readonly string[]): Json | null {
  if (!isObject(value)) {
    w.errors.push(`${path}: expected an object`);
    return null;
  }
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) w.errors.push(`${path === "" ? "" : `${path}.`}${key}: unknown field`);
  }
  let complete = true;
  for (const key of keys) {
    if (!(key in value)) {
      w.errors.push(`${path === "" ? "" : `${path}.`}${key}: missing`);
      complete = false;
    }
  }
  return complete ? value : null;
}

function str(w: Walker, value: unknown, path: string, max: number, allowEmpty = false): string {
  if (typeof value !== "string") {
    w.errors.push(`${path}: expected text`);
    return "";
  }
  const trimmed = value.trim();
  if (!allowEmpty && trimmed === "") w.errors.push(`${path}: empty`);
  if (trimmed.length > max) w.errors.push(`${path}: longer than ${max} characters`);
  return trimmed;
}

function arr(w: Walker, value: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(value)) {
    w.errors.push(`${path}: expected a list`);
    return [];
  }
  if (value.length > max) w.errors.push(`${path}: more than ${max}`);
  return value.slice(0, max);
}

function oneOf<T extends string>(
  w: Walker,
  value: unknown,
  path: string,
  allowed: readonly T[],
  what: string,
): T {
  if (typeof value === "string" && (allowed as readonly string[]).includes(value))
    return value as T;
  w.errors.push(`${path}: ${JSON.stringify(value)} is not ${what}`);
  return allowed[0] as T;
}

function unique(w: Walker, names: string[], path: (i: number) => string): void {
  const seen = new Set<string>();
  names.forEach((name, i) => {
    if (seen.has(name)) w.errors.push(`${path(i)}: ${JSON.stringify(name)} is listed twice`);
    seen.add(name);
  });
}

function entityAt(w: Walker, value: unknown, path: string): PlanEntity | null {
  const o = fieldsOf(w, value, path, ["name", "fields", "relations"]);
  if (o === null) return null;
  const name = str(w, o.name, `${path}.name`, LIMITS.name);
  if (name !== "" && !PASCAL.test(name)) {
    w.errors.push(`${path}.name: ${JSON.stringify(name)} is not a PascalCase name`);
  } else if (name !== "") {
    const problem = entityNameProblem(name);
    if (problem !== null) w.errors.push(`${path}.name: ${problem}`);
  }
  const fields = arr(w, o.fields, `${path}.fields`, 40).map((item, i): PlanField => {
    const at = `${path}.fields[${i}]`;
    const f = fieldsOf(w, item, at, ["name", "type", "required"]);
    if (f === null) return { name: "", type: "text", required: false };
    const fieldName = str(w, f.name, `${at}.name`, LIMITS.name);
    const problem = fieldName === "" ? null : fieldNameProblem(fieldName);
    if (problem !== null) w.errors.push(`${at}.name: ${problem}`);
    else if (fieldName !== "" && !CAMEL.test(fieldName)) {
      w.errors.push(`${at}.name: ${JSON.stringify(fieldName)} is not a camelCase name`);
    }
    if (typeof f.required !== "boolean") w.errors.push(`${at}.required: expected true or false`);
    return {
      name: fieldName,
      type: oneOf(w, f.type, `${at}.type`, FIELD_TYPES, "a field type"),
      required: f.required === true,
    };
  });
  unique(
    w,
    fields.map((f) => f.name),
    (i) => `${path}.fields[${i}].name`,
  );
  const relations = arr(w, o.relations, `${path}.relations`, 20).map((item, i) => {
    const at = `${path}.relations[${i}]`;
    const r = fieldsOf(w, item, at, ["kind", "entity"]);
    if (r === null) return { kind: "belongs-to" as const, entity: "" };
    return {
      kind: oneOf(w, r.kind, `${at}.kind`, RELATION_KINDS, "a relation kind"),
      entity: str(w, r.entity, `${at}.entity`, LIMITS.name),
    };
  });
  return { name, fields, relations };
}

function checkRelations(
  w: Walker,
  entities: PlanEntity[],
  names: readonly string[],
  base: string,
  indexed = true,
): void {
  entities.forEach((entity, i) =>
    entity.relations.forEach((relation, j) => {
      if (relation.entity === "" || names.includes(relation.entity)) return;
      const at = indexed ? `${base}[${i}]` : base;
      w.errors.push(
        `${at}.relations[${j}].entity: ${JSON.stringify(relation.entity)} is not an entity`,
      );
    }),
  );
}

function routeAt(w: Walker, value: unknown, path: string, surfaces: readonly Surface[]): PlanRoute {
  const o = fieldsOf(w, value, path, ["path", "kind", "surface", "purpose"]);
  if (o === null) return { path: "", kind: "page", surface: "public", purpose: "" };
  const routePath = str(w, o.path, `${path}.path`, 200);
  const parsed = routePath === "" ? null : parseRoutePath(routePath);
  if (typeof parsed === "string") {
    w.errors.push(`${path}.path: ${JSON.stringify(routePath)} is not a route path: ${parsed}`);
  }
  const surface = oneOf(w, o.surface, `${path}.surface`, SURFACE_IDS, "a surface");
  if (SURFACE_IDS.includes(surface) && !surfaces.includes(surface)) {
    w.errors.push(`${path}.surface: ${JSON.stringify(surface)} is not one of the plan's surfaces`);
  }
  return {
    path: routePath,
    kind: oneOf(w, o.kind, `${path}.kind`, ROUTE_KINDS, "page or api"),
    surface,
    purpose: str(w, o.purpose, `${path}.purpose`, LIMITS.purpose),
  };
}

function flowAt(w: Walker, value: unknown, path: string): PlanFlow {
  const o = fieldsOf(w, value, path, ["name", "purpose", "steps"]);
  if (o === null) return { name: "", purpose: "", steps: [] };
  return {
    name: str(w, o.name, `${path}.name`, LIMITS.name),
    purpose: str(w, o.purpose, `${path}.purpose`, LIMITS.purpose),
    steps: arr(w, o.steps, `${path}.steps`, 20).map((step, i) =>
      str(w, step, `${path}.steps[${i}]`, LIMITS.step),
    ),
  };
}

function questionAt(w: Walker, value: unknown, path: string): PlanQuestion {
  const o = fieldsOf(w, value, path, ["id", "question", "why", "options", "recommended"]);
  if (o === null) return { id: "", question: "", why: "", options: [], recommended: "" };
  const id = str(w, o.id, `${path}.id`, LIMITS.id);
  if (id !== "" && !KEBAB.test(id))
    w.errors.push(`${path}.id: ${JSON.stringify(id)} is not kebab-case`);
  const rawOptions = arr(w, o.options, `${path}.options`, 5);
  if (Array.isArray(o.options) && o.options.length < 2) {
    w.errors.push(`${path}.options: expected 2 to 5, got ${o.options.length}`);
  }
  const options = rawOptions.map((item, i) => {
    const at = `${path}.options[${i}]`;
    const option = fieldsOf(w, item, at, ["id", "label"]);
    if (option === null) return { id: "", label: "" };
    return {
      id: str(w, option.id, `${at}.id`, LIMITS.id),
      label: str(w, option.label, `${at}.label`, LIMITS.label),
    };
  });
  unique(
    w,
    options.map((o) => o.id),
    (i) => `${path}.options[${i}].id`,
  );
  const recommended = str(w, o.recommended, `${path}.recommended`, LIMITS.id);
  if (recommended !== "" && !options.some((option) => Object.is(option.id, recommended))) {
    w.errors.push(`${path}.recommended: ${JSON.stringify(recommended)} is not one of its options`);
  }
  return {
    id,
    question: str(w, o.question, `${path}.question`, LIMITS.question),
    why: str(w, o.why, `${path}.why`, LIMITS.why, true),
    options,
    recommended,
  };
}

function dedupe<T extends string>(items: T[]): T[] {
  return [...new Set(items)];
}

export interface PlanValidationOptions {
  /** 2 on the first turn; later turns may have no questions left. */
  minQuestions?: number;
  maxQuestions?: number;
  /**
   * Entities the app has already, which a new entity may relate to: Project settings'
   * re-describe returns only what is new (PRD-154 step 5).
   */
  knownEntities?: readonly string[];
}

const PLAN_KEYS = PLAN_JSON_SCHEMA.required;

export function validatePlan(
  value: unknown,
  options: PlanValidationOptions = {},
): { ok: true; plan: ClaudePlan } | { ok: false; errors: string[] } {
  if (!isObject(value)) return { ok: false, errors: ["plan: expected an object"] };
  const w: Walker = { errors: [] };
  const o = fieldsOf(w, value, "", PLAN_KEYS);
  if (o === null) return { ok: false, errors: w.errors };

  const surfaces = dedupe(
    arr(w, o.surfaces, "surfaces", 4).map((s, i) =>
      oneOf(w, s, `surfaces[${i}]`, SURFACE_IDS, "a surface"),
    ),
  );
  if (Array.isArray(o.surfaces) && o.surfaces.length === 0) w.errors.push("surfaces: empty");
  const rawEntities = arr(w, o.entities, "entities", 30);
  const parsed = rawEntities.map((e, i) => entityAt(w, e, `entities[${i}]`));
  const entities = parsed.filter((e): e is PlanEntity => e !== null);
  unique(
    w,
    entities.map((e) => e.name),
    (i) => `entities[${i}].name`,
  );
  // Names from every entity, a partial one too, so its gaps are not reported twice.
  const names = [
    ...rawEntities.map((e) => (isObject(e) && typeof e.name === "string" ? e.name.trim() : "")),
    ...(options.knownEntities ?? []),
  ];
  parsed.forEach((entity, i) => {
    if (entity !== null) checkRelations(w, [entity], names, `entities[${i}]`, false);
  });
  const routes = arr(w, o.routes, "routes", 80).map((r, i) =>
    routeAt(w, r, `routes[${i}]`, surfaces),
  );
  unique(
    w,
    routes.map((r) => r.path),
    (i) => `routes[${i}].path`,
  );
  const flows = arr(w, o.flows, "flows", 20).map((f, i) => flowAt(w, f, `flows[${i}]`));
  unique(
    w,
    flows.map((f) => f.name),
    (i) => `flows[${i}].name`,
  );
  const min = options.minQuestions ?? 2;
  const max = options.maxQuestions ?? 7;
  if (Array.isArray(o.questions) && (o.questions.length < min || o.questions.length > max)) {
    w.errors.push(`questions: expected ${min} to ${max}, got ${o.questions.length}`);
  }
  const questions = arr(w, o.questions, "questions", Number.MAX_SAFE_INTEGER)
    .slice(0, max)
    .map((q, i) => questionAt(w, q, `questions[${i}]`));
  unique(
    w,
    questions.map((q) => q.id),
    (i) => `questions[${i}].id`,
  );
  const plan: ClaudePlan = {
    appName: str(w, o.appName, "appName", LIMITS.appName),
    message: str(w, o.message, "message", LIMITS.message),
    surfaces,
    category: oneOf(w, o.category, "category", CATEGORY_IDS, "one of the 14 categories"),
    capabilities: dedupe(
      arr(w, o.capabilities, "capabilities", 20).map((c, i) =>
        oneOf(w, c, `capabilities[${i}]`, CAPABILITY_IDS, "a capability"),
      ),
    ),
    entities,
    routes,
    flows,
    questions,
    assumptions: arr(w, o.assumptions, "assumptions", 12).map((a, i) =>
      str(w, a, `assumptions[${i}]`, LIMITS.assumption),
    ),
  };
  return w.errors.length === 0 ? { ok: true, plan } : { ok: false, errors: w.errors };
}

/** One route from a blueprint edit. */
export function validateRoute(value: unknown, surfaces: readonly Surface[]): Validated<PlanRoute> {
  const w: Walker = { errors: [] };
  const route = routeAt(w, value, "route", surfaces);
  return w.errors.length === 0 ? { ok: true, value: route } : { ok: false, errors: w.errors };
}

/** One entity from a blueprint edit; its relations may name itself or the others. */
export function validateEntity(value: unknown, others: readonly string[]): Validated<PlanEntity> {
  const w: Walker = { errors: [] };
  const entity = entityAt(w, value, "entity");
  if (entity !== null) checkRelations(w, [entity], [...others, entity.name], "entity", false);
  return entity !== null && w.errors.length === 0
    ? { ok: true, value: entity }
    : { ok: false, errors: w.errors };
}

export function validateFlow(value: unknown): Validated<PlanFlow> {
  const w: Walker = { errors: [] };
  const flow = flowAt(w, value, "flow");
  return w.errors.length === 0 ? { ok: true, value: flow } : { ok: false, errors: w.errors };
}

// ---------------------------------------------------------------------------
// The onboarding document, .fast/studio/plan.json
// ---------------------------------------------------------------------------

/**
 * start: nothing described yet. planning: the first planning turn runs. planned: Claude's plan
 * is in. manual: no Claude plan, the question graph as a form. handoff: Build it was pressed.
 */
export type PlanStatus = "start" | "planning" | "planned" | "manual" | "handoff";

export interface PlanAttachment {
  id: string;
  name: string;
  kind: "text" | "image";
  bytes: number;
}

export type QuestionAnswer = { option: string } | { text: string } | { later: true };

export interface PlanDocQuestion extends PlanQuestion {
  answer: QuestionAnswer | null;
}

export interface ThreadEntry {
  role: "user" | "claude" | "note";
  text: string;
  at: string;
}

export interface PlanDoc {
  version: 1;
  /** Bumped by every planning turn that changed the blueprint. */
  revision: number;
  mode: "describe" | "forms";
  status: PlanStatus;
  description: string;
  likeSite: string | null;
  attachments: PlanAttachment[];
  appName: string | null;
  /** The user renamed the app, so a later plan's name does not replace it. */
  appNameEdited: boolean;
  /** The user's own graph answers, which win over Claude's. */
  answers: Answers;
  /** Surfaces, category, capabilities and entity names from Claude's latest plan. */
  prefill: Answers;
  /** Pages, data and flows from Claude or edited by hand; null derives them from the answers. */
  lists: Blueprint | null;
  assumptions: string[];
  questions: PlanDocQuestion[];
  thread: ThreadEntry[];
  /** The user's answers and replies no planning turn has applied yet. */
  pending: string[];
  /** A planning turn is running. */
  working: boolean;
  /** What the latest planning turn added, to highlight. */
  fresh: { routes: string[]; entities: string[]; flows: string[] };
  note: string | null;
  handoff: { at: string; message: string } | null;
  updatedAt: string;
}

export function emptyPlanDoc(now = new Date()): PlanDoc {
  return {
    version: 1,
    revision: 0,
    mode: "describe",
    status: "start",
    description: "",
    likeSite: null,
    attachments: [],
    appName: null,
    appNameEdited: false,
    answers: {},
    prefill: {},
    lists: null,
    assumptions: [],
    questions: [],
    thread: [],
    pending: [],
    working: false,
    fresh: { routes: [], entities: [], flows: [] },
    note: null,
    handoff: null,
    updatedAt: now.toISOString(),
  };
}

export function resolvedOf(doc: PlanDoc): Resolved {
  return resolveAnswers(doc.answers, doc.prefill);
}

export function blueprintOf(doc: PlanDoc): Blueprint {
  return doc.lists ?? blueprintFromAnswers(resolvedOf(doc).values);
}

/** What keeps the plan from being built: graph requirements and blueprint gaps. */
export function planIssues(doc: PlanDoc): string[] {
  const issues = answerIssues(resolvedOf(doc).values).map((issue) => issue.message);
  if (doc.working || doc.pending.length > 0) issues.push("Claude is still updating the plan.");
  const blueprint = blueprintOf(doc);
  if (blueprint.routes.length === 0) issues.push("The plan has no pages yet.");
  const surfaces = (resolvedOf(doc).values.surfaces ?? []) as string[];
  for (const route of blueprint.routes) {
    if (!surfaces.includes(route.surface)) {
      issues.push(`${route.path} is on the ${route.surface} surface, which the app no longer has.`);
    }
  }
  return issues;
}

// ---------------------------------------------------------------------------
// A saved plan, checked as strictly as Claude's: plan.json is a file anything can edit
// ---------------------------------------------------------------------------

const STATUSES: readonly PlanStatus[] = ["start", "planning", "planned", "manual", "handoff"];
const ROLES: readonly ThreadEntry["role"][] = ["user", "claude", "note"];
const ATTACHMENT_ID = /^[0-9a-f]{16}$/;

function isText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max;
}

function isTextList(value: unknown, max: number, each: number): value is string[] {
  return Array.isArray(value) && value.length <= max && value.every((v) => isText(v, each));
}

function answersOk(value: unknown): value is Answers {
  if (!isObject(value)) return false;
  return Object.entries(value).every(([id, answer]) => normalizeAnswer(id, answer) !== null);
}

function answerOk(answer: unknown, question: PlanQuestion): boolean {
  if (answer === null) return true;
  if (!isObject(answer)) return false;
  const keys = Object.keys(answer);
  if (keys.length !== 1) return false;
  if ("option" in answer) return question.options.some((o) => Object.is(o.id, answer.option));
  if ("text" in answer) return isText(answer.text, 4_000);
  return answer.later === true;
}

/** The saved plan when every part of it is valid, or null. */
export function validatePlanDoc(value: unknown): PlanDoc | null {
  if (!isObject(value) || value.version !== 1) return null;
  const v = value;
  const keys = Object.keys(emptyPlanDoc());
  if (Object.keys(v).some((key) => !keys.includes(key))) return null;
  if (!keys.every((key) => key in v)) return null;
  if (!Number.isInteger(v.revision) || (v.revision as number) < 0) return null;
  if (v.mode !== "describe" && v.mode !== "forms") return null;
  if (!(STATUSES as readonly unknown[]).includes(v.status)) return null;
  if (!isText(v.description, 20_000) || !isText(v.updatedAt, 40)) return null;
  if (v.likeSite !== null && !(isText(v.likeSite, 500) && /^https?:\/\//.test(v.likeSite))) {
    return null;
  }
  if (v.appName !== null && !isText(v.appName, LIMITS.appName)) return null;
  if (typeof v.appNameEdited !== "boolean" || typeof v.working !== "boolean") return null;
  if (!answersOk(v.answers) || !answersOk(v.prefill)) return null;
  if (!isTextList(v.assumptions, 12, LIMITS.assumption)) return null;
  if (!isTextList(v.pending, 100, 4_000)) return null;
  if (v.note !== null && !isText(v.note, 2_000)) return null;
  if (
    !Array.isArray(v.attachments) ||
    v.attachments.length > 5 ||
    !v.attachments.every(
      (a) =>
        isObject(a) &&
        Object.keys(a).length === 4 &&
        typeof a.id === "string" &&
        ATTACHMENT_ID.test(a.id) &&
        isText(a.name, 100) &&
        (a.kind === "text" || a.kind === "image") &&
        Number.isInteger(a.bytes),
    )
  ) {
    return null;
  }
  if (
    !Array.isArray(v.thread) ||
    !v.thread.every(
      (e) =>
        isObject(e) &&
        Object.keys(e).length === 3 &&
        (ROLES as readonly unknown[]).includes(e.role) &&
        isText(e.text, 20_000) &&
        isText(e.at, 40),
    )
  ) {
    return null;
  }
  if (
    !isObject(v.fresh) ||
    !["routes", "entities", "flows"].every((k) => isTextList((v.fresh as Json)[k], 100, 200))
  ) {
    return null;
  }
  if (v.handoff !== null) {
    const h = v.handoff;
    if (!isObject(h) || !isText(h.at, 40) || !isText(h.message, 2_000)) return null;
  }
  if (!Array.isArray(v.questions) || v.questions.length > 20) return null;
  for (const raw of v.questions) {
    if (!isObject(raw)) return null;
    const { answer, ...question } = raw;
    const w: Walker = { errors: [] };
    const parsed = questionAt(w, question, "question");
    if (w.errors.length > 0 || !answerOk(answer, parsed)) return null;
  }
  if (v.lists !== null) {
    if (!isObject(v.lists)) return null;
    const lists = fieldsOf({ errors: [] }, v.lists, "lists", ["entities", "routes", "flows"]);
    if (lists === null || Object.keys(v.lists).length !== 3) return null;
    const entities = Array.isArray(lists.entities) ? lists.entities : null;
    const routes = Array.isArray(lists.routes) ? lists.routes : null;
    const flows = Array.isArray(lists.flows) ? lists.flows : null;
    if (entities === null || routes === null || flows === null) return null;
    const names = entities.map((e) => (isObject(e) ? e.name : null)).filter(isNameString);
    for (const entity of entities) {
      const others = names.filter((n) => !(isObject(entity) && Object.is(n, entity.name)));
      if (!validateEntity(entity, others).ok) return null;
    }
    if (!routes.every((route) => validateRoute(route, SURFACE_IDS).ok)) return null;
    if (!flows.every((flow) => validateFlow(flow).ok)) return null;
  }
  return value as unknown as PlanDoc;
}

function isNameString(value: unknown): value is string {
  return typeof value === "string";
}
