// PRD-154 step 3 (FR2, FR6): onboarding in a folder with no app yet. The user describes the app;
// a read-only planning turn of their own `claude` returns a plan (validated against the fixed
// schema) that pre-fills the question graph and the blueprint; answers and replies are applied by
// later planning turns, one at a time, while the user keeps answering. Without Claude, or when a
// plan cannot be used, the same graph is shown as a form. Everything lives in
// .fast/studio/plan.json, so a refresh or a restart resumes. Nothing of the app is written here:
// Build it hands the plan to the build step (step 4).

import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import { appPath } from "./app-files";
import { type HandOff, savedOnly } from "./build-handoff";
import type { ClaudeAvailability } from "./claude-bridge";
import type { Answer } from "./claude-service";
import { type FirstTurnInput, firstTurnPrompt, laterTurnPrompt } from "./plan-prompt";
import { type RunningPlanningTurn, runPlanningTurn } from "./planner";
import { statePath, writeStateFile } from "./state-dir";
import { normalizeAnswer, questionById, type Surface } from "./ui/onboarding/graph";
import {
  type Blueprint,
  blueprintOf,
  type ClaudePlan,
  DOC_LIMITS,
  emptyPlanDoc,
  type PlanAttachment,
  type PlanDoc,
  type PlanDocQuestion,
  planIssues,
  resolvedOf,
  validateEntity,
  validateFlow,
  validatePlanDoc,
  validateRoute,
} from "./ui/onboarding/plan";

/** The plan, in Studio's state folder outside the app. */
export function planFile(root: string): string {
  return statePath(root, "plan.json");
}
/** Outside .fast/studio, which a planning turn may not read. */
export const ATTACHMENTS_DIR = ".fast/attachments";

const DESCRIPTION_MAX = 20_000;
const REPLY_MAX = 4_000;
const SITE_MAX = 500;
const NAME_MAX = 60;
const TEXT_ATTACHMENT_MAX = 200 * 1024;
const IMAGE_ATTACHMENT_MAX = 5 * 1024 * 1024;
const ATTACHMENTS_MAX = 5;

/** The most bytes an upload of this content type may have, so a request can be cut off early. */
export function attachmentLimit(type: string): { bytes: number; error: string } {
  return type.startsWith("image/")
    ? { bytes: IMAGE_ATTACHMENT_MAX, error: "Images up to 5 MB." }
    : { bytes: TEXT_ATTACHMENT_MAX, error: "Text files up to 200 KB." };
}
const DEFAULT_PLAN_TIMEOUT_MS = 10 * 60_000;
const UPDATING = "Claude is updating the plan; change it once that is done.";
const QUEUE_FULL = "Too many answers are waiting for Claude. Retry first.";

/** How a pending entry names its question, so a new choice can replace a queued one. */
function choicePrefix(question: PlanDocQuestion): string {
  return `${question.question} (${question.id}): `;
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

const UNREADABLE = "The saved plan could not be read, so onboarding starts fresh.";

/** The saved plan, or an empty one. A plan saved mid-turn reads back idle. */
export function loadPlan(root: string): PlanDoc {
  let text: string;
  try {
    text = readFileSync(planFile(root), "utf8");
  } catch {
    return emptyPlanDoc();
  }
  let doc: PlanDoc | null = null;
  try {
    doc = validatePlanDoc(JSON.parse(text) as unknown);
  } catch {
    doc = null;
  }
  if (doc === null) return { ...emptyPlanDoc(), note: UNREADABLE };
  if (doc.status === "planning") {
    doc.status = "start";
    doc.thread = [];
    doc.note = "Studio stopped while Claude was planning. Start again when you are ready.";
  }
  doc.working = false;
  return doc;
}

export function savePlan(root: string, doc: PlanDoc): void {
  writeStateFile(planFile(root), `${JSON.stringify(doc, null, 2)}\n`);
}

// ---------------------------------------------------------------------------
// Attachments: read in the browser, kept on this machine
// ---------------------------------------------------------------------------

const IMAGE_TYPES: { ext: string; magic: number[] }[] = [
  { ext: "png", magic: [0x89, 0x50, 0x4e, 0x47] },
  { ext: "jpg", magic: [0xff, 0xd8, 0xff] },
  { ext: "gif", magic: [0x47, 0x49, 0x46, 0x38] },
  { ext: "webp", magic: [0x52, 0x49, 0x46, 0x46] },
];

function imageExt(bytes: Uint8Array): string | null {
  for (const type of IMAGE_TYPES) {
    if (type.magic.every((byte, i) => Object.is(bytes[i], byte))) {
      // RIFF is WebP only with WEBP at offset 8.
      if (type.ext === "webp" && new TextDecoder().decode(bytes.slice(8, 12)) !== "WEBP") continue;
      return type.ext;
    }
  }
  return null;
}

function cleanName(name: string): string {
  const base = basename(name.replace(/\\/g, "/")).replace(/[\u0000-\u001f\u007f]/g, "");
  return (base.trim() || "attachment").slice(0, 100);
}

function attachmentFile(attachment: PlanAttachment): string {
  const ext = attachment.kind === "text" ? "txt" : (attachment.name.split(".").pop() ?? "img");
  return `${attachment.id}.${attachment.kind === "text" ? ext : ext.toLowerCase()}`;
}

/**
 * Writes one attachment under .fast/attachments with step 1's checks: no component of the path
 * may be a link, the folder is created 0700, and the file goes to a new 0600 file renamed into
 * place after checking again, so a link swapped in meanwhile is never followed.
 */
function writeAttachment(root: string, file: string, bytes: Uint8Array): void {
  const abs = appPath(root, `${ATTACHMENTS_DIR}/${file}`);
  const dir = dirname(abs);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  appPath(root, ATTACHMENTS_DIR);
  chmodSync(dir, 0o700);
  const temp = join(dir, `.${file}.${randomBytes(6).toString("hex")}.tmp`);
  writeFileSync(temp, bytes, { mode: 0o600, flag: "wx" });
  try {
    appPath(root, `${ATTACHMENTS_DIR}/${file}`);
    renameSync(temp, abs);
  } catch (error) {
    rmSync(temp, { force: true });
    throw error;
  }
}

// ---------------------------------------------------------------------------
// The service
// ---------------------------------------------------------------------------

export interface OnboardingOptions {
  root: string;
  broadcast(message: Record<string, unknown>): void;
  findBin(): string | null;
  availability(): Promise<ClaudeAvailability>;
  /** A planning turn is stopped after this long: FAST_STUDIO_PLAN_TIMEOUT_MS, or 10 minutes. */
  timeoutMs?: number;
  /** Where Build it sends a complete plan: Studio's build service. */
  handOff?: HandOff;
}

export type BuildAnswer =
  | { ok: true; ready: boolean; issues: string[]; message: string | null }
  | { ok: false; status: number; error: string };

export type EditInput = {
  kind: "route" | "entity" | "flow";
  /** The item's path or name; null adds one. */
  key: string | null;
  /** The new item; null removes it. */
  value: unknown;
};

export interface Onboarding {
  plan(): PlanDoc;
  start(input: { description: string; likeSite: string | null }): Promise<Answer<object>>;
  setMode(mode: "describe" | "forms"): Answer<object>;
  answer(questionId: string, choice: { option?: string; later?: boolean }): Answer<object>;
  reply(text: string): Answer<object>;
  setAnswer(id: string, value: unknown): Answer<object>;
  edit(input: EditInput): Answer<object>;
  rename(name: string): Answer<object>;
  build(): Promise<BuildAnswer>;
  reopen(): Answer<object>;
  /** Project settings puts a proposal into the plan, or puts the plan back (PRD-154 step 5). */
  replace(next: PlanDoc): Answer<object>;
  retry(): Answer<object>;
  reset(): Answer<object>;
  attach(input: {
    name: string;
    type: string;
    bytes: Uint8Array;
  }): Promise<Answer<{ attachment: PlanAttachment }>>;
  detach(id: string): Answer<object>;
  stop(): boolean;
  /** Resolves once no planning turn runs or is due. */
  settled(): Promise<void>;
  shutdown(): Promise<void>;
  stopNow(): void;
}

const OK = { ok: true } as const;

function fail(status: number, error: string): { ok: false; status: number; error: string } {
  return { ok: false, status, error };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function timeoutFromEnv(): number {
  const value = Number(process.env.FAST_STUDIO_PLAN_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_PLAN_TIMEOUT_MS;
}

function availabilityNote(found: ClaudeAvailability): string {
  const why =
    found.state === "missing" ? "Claude Code is not installed" : "Claude Code is not signed in";
  return `${why}, so here are the questions as a form. Every one has a default, so skip what you like.`;
}

export function createOnboarding(options: OnboardingOptions): Onboarding {
  const { root } = options;
  const timeoutMs = options.timeoutMs ?? timeoutFromEnv();
  let doc = loadPlan(root);
  let current: RunningPlanningTurn | null = null;
  let idle: Promise<void> = Promise.resolve();
  let lastTurnFailed = false;
  // Stop pressed during the running turn, as opposed to a timeout or a failure.
  let stopRequested = false;
  // Bumped by a reset: a turn started for an older plan drops its outcome.
  let generation = 0;
  // How many of the first pending entries the running turn was given: those cannot be taken back.
  let inFlight = 0;

  function persist(): void {
    doc.updatedAt = new Date().toISOString();
    savePlan(root, doc);
    options.broadcast({ type: "plan", plan: doc, issues: planIssues(doc) });
  }

  function now(): string {
    return new Date().toISOString();
  }

  function promptInput(): FirstTurnInput {
    return {
      description: doc.description,
      likeSite: doc.likeSite,
      attachments: doc.attachments.map((attachment) => {
        const rel = `${ATTACHMENTS_DIR}/${attachmentFile(attachment)}`;
        if (attachment.kind === "image") return { name: attachment.name, kind: "image", path: rel };
        let text = "";
        try {
          text = readFileSync(join(root, rel), "utf8");
        } catch {
          text = "(this attachment could not be read)";
        }
        return { name: attachment.name, kind: "text", text };
      }),
    };
  }

  function fallback(note: string): void {
    doc.status = "manual";
    doc.mode = "forms";
    doc.working = false;
    doc.note = note;
  }

  function materialize(): Blueprint {
    doc.lists ??= structuredClone(blueprintOf(doc));
    return doc.lists;
  }

  /** Claude's plan over the current one: Claude's pre-fills, the user's answers still on top. */
  function applyPlan(plan: ClaudePlan, first: boolean): void {
    const before = blueprintOf(doc);
    const had = {
      routes: new Set(before.routes.map((r) => r.path)),
      entities: new Set(before.entities.map((e) => e.name)),
      flows: new Set(before.flows.map((f) => f.name)),
    };
    if (!doc.appNameEdited) doc.appName = plan.appName;
    doc.prefill = {
      surfaces: plan.surfaces,
      category: plan.category,
      capabilities: plan.capabilities,
      "data.entities": plan.entities.map((e) => e.name),
    };
    // A graph answer of the user's for the starter data would otherwise hide Claude's entities.
    delete doc.answers["data.entities"];
    doc.lists = { entities: plan.entities, routes: plan.routes, flows: plan.flows };
    doc.assumptions = plan.assumptions;
    doc.fresh = first
      ? { routes: [], entities: [], flows: [] }
      : {
          routes: plan.routes.map((r) => r.path).filter((p) => !had.routes.has(p)),
          entities: plan.entities.map((e) => e.name).filter((n) => !had.entities.has(n)),
          flows: plan.flows.map((f) => f.name).filter((n) => !had.flows.has(n)),
        };
    const answered = doc.questions.filter((q) => q.answer !== null);
    const next: PlanDocQuestion[] = first ? [] : [...answered];
    for (const question of plan.questions) {
      if (next.length >= DOC_LIMITS.questions) break;
      if (next.some((q) => Object.is(q.id, question.id))) continue;
      next.push({ ...question, answer: null });
    }
    doc.questions = next;
    doc.thread.push({ role: "claude", text: plan.message, at: now() });
    doc.revision += 1;
    doc.status = "planned";
    doc.note = null;
  }

  async function ready(): Promise<{ ok: true; bin: string } | { ok: false; note: string }> {
    const found = await options.availability();
    const bin = options.findBin();
    if (found.state !== "ready" || bin === null) {
      return {
        ok: false,
        note: availabilityNote(found.state === "ready" ? { state: "missing" } : found),
      };
    }
    return { ok: true, bin };
  }

  async function firstTurn(gen: number): Promise<void> {
    if (gen !== generation) return;
    const found = await ready();
    if (gen !== generation) return;
    if (!found.ok) {
      fallback(found.note);
      persist();
      return;
    }
    stopRequested = false;
    current = runPlanningTurn({
      bin: found.bin,
      root,
      prompt: firstTurnPrompt(promptInput()),
      minQuestions: 2,
      timeoutMs,
    });
    const turn = current;
    const outcome = await turn.done;
    if (Object.is(current, turn)) current = null;
    // Reset while it ran: the outcome belongs to a plan that is gone.
    if (gen !== generation || doc.status !== "planning") return;
    doc.working = false;
    if (stopRequested && !outcome.ok) {
      // Stopped on purpose: back to the prompt to change the description, not to the forms.
      doc.status = "start";
      doc.thread = [];
      doc.note = "Planning stopped. Your description is kept; change it or start again.";
    } else if (outcome.ok) applyPlan(outcome.plan, true);
    else {
      fallback(
        `Claude's plan could not be used (${outcome.error}), so here are the questions as a form. Every one has a default; your description is kept.`,
      );
    }
    persist();
  }

  /** Applies pending answers and replies with later turns until none is left or one fails. */
  async function pump(): Promise<void> {
    const gen = generation;
    await pumpOnce(gen);
    if (gen === generation && doc.working && current === null) {
      doc.working = false;
      persist();
    }
  }

  async function pumpOnce(gen: number): Promise<void> {
    while (doc.pending.length > 0 && doc.status === "planned" && current === null) {
      const found = await ready();
      if (gen !== generation) return;
      if (!found.ok) {
        doc.thread.push({ role: "note", text: found.note, at: now() });
        persist();
        return;
      }
      // A Decide later during the await may have taken the only queued answer back.
      if (doc.pending.length === 0 || doc.status !== "planned" || current !== null) return;
      const batch = doc.pending.length;
      inFlight = batch;
      stopRequested = false;
      doc.working = true;
      persist();
      current = runPlanningTurn({
        bin: found.bin,
        root,
        prompt: laterTurnPrompt(doc, promptInput()),
        minQuestions: 0,
        timeoutMs,
      });
      const turn = current;
      const outcome = await turn.done;
      if (Object.is(current, turn)) current = null;
      inFlight = 0;
      if (gen !== generation || doc.status !== "planned") return;
      doc.working = false;
      if (outcome.ok) {
        doc.pending = doc.pending.slice(batch);
        applyPlan(outcome.plan, false);
        lastTurnFailed = false;
        persist();
        continue;
      }
      lastTurnFailed = true;
      doc.thread.push({
        role: "note",
        text: `Claude could not update the plan (${outcome.error}). Your answers are kept; the blueprint is unchanged. Retry, or send another message.`,
        at: now(),
      });
      persist();
      return;
    }
  }

  function schedule(task: () => Promise<void>): void {
    idle = idle.then(task).catch((error: unknown) => {
      doc.working = false;
      doc.thread.push({
        role: "note",
        text: `Studio hit an error: ${messageOf(error)}`,
        at: now(),
      });
      persist();
    });
  }

  function pendingFull(): boolean {
    return doc.pending.length >= DOC_LIMITS.pending;
  }

  /** The not-yet-sent pending entry of this question's earlier choice, or -1. */
  function queuedChoice(question: PlanDocQuestion): number {
    const prefix = choicePrefix(question);
    return doc.pending.findIndex((p, i) => i >= inFlight && p.startsWith(prefix));
  }

  function queue(entry: string): void {
    doc.pending.push(entry);
    // Shown as updating from this moment, not only once the turn has started.
    if (!lastTurnFailed) doc.working = true;
    persist();
    if (!lastTurnFailed) schedule(pump);
  }

  // Answers saved before a restart that no turn applied yet.
  if (doc.status === "planned" && doc.pending.length > 0) schedule(pump);

  function parseSite(raw: string | null): string | null | false {
    if (raw === null || raw.trim() === "") return null;
    const text = raw.trim();
    if (text.length > SITE_MAX) return false;
    try {
      const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : false;
    } catch {
      return false;
    }
  }

  return {
    plan: () => doc,

    async start(input): Promise<Answer<object>> {
      const description = input.description.trim();
      if (description === "" && doc.attachments.length === 0) {
        return fail(400, "Describe the app, or attach a sketch or spec.");
      }
      if (description.length > DESCRIPTION_MAX) return fail(413, "The description is too long.");
      const site = parseSite(input.likeSite);
      if (site === false) return fail(400, "A site you like is an http or https address.");
      if (doc.status !== "start") {
        return fail(409, "Onboarding has started. Start over to describe a new app.");
      }
      doc.description = description;
      doc.likeSite = site;
      const extras = [
        ...doc.attachments.map(
          (a) => `Attached ${a.kind === "image" ? "sketch" : "spec"}: ${a.name}`,
        ),
        ...(site === null ? [] : [`Like this site: ${site}`]),
      ];
      doc.thread = [
        {
          role: "user",
          text: [description, ...extras].filter((s) => s !== "").join("\n"),
          at: now(),
        },
      ];
      doc.status = "planning";
      doc.mode = "describe";
      doc.working = true;
      doc.note = null;
      persist();
      const gen = generation;
      schedule(() => firstTurn(gen));
      return OK;
    },

    setMode(mode): Answer<object> {
      if (doc.working && doc.status === "planning") {
        return fail(409, "Claude is planning; stop it first.");
      }
      if (mode === "forms") {
        if (doc.status === "start") {
          doc.status = "manual";
          doc.note = null;
        }
        doc.mode = "forms";
      } else if (doc.status === "manual" && doc.revision === 0) {
        // No plan from Claude yet: describing starts from the prompt again.
        doc.status = "start";
        doc.mode = "describe";
      } else {
        doc.mode = "describe";
      }
      persist();
      return OK;
    },

    answer(questionId, choice): Answer<object> {
      const question = doc.questions.find((q) => Object.is(q.id, questionId));
      if (question === undefined) return fail(404, "No such question.");
      if (doc.status !== "planned") return fail(409, "There is no plan to answer yet.");
      if (choice.later === true) {
        if (question.answer !== null && "later" in question.answer) return OK;
        question.answer = { later: true };
        // An earlier choice Claude has not been given yet no longer stands.
        const earlier = queuedChoice(question);
        if (earlier !== -1) doc.pending.splice(earlier, 1);
        doc.thread.push({ role: "user", text: "Decide later", at: now() });
        persist();
        return OK;
      }
      const option = question.options.find((o) => Object.is(o.id, choice.option));
      if (option === undefined) return fail(400, "That is not one of the question's options.");
      const had = question.answer;
      if (had !== null && "option" in had && Object.is(had.option, option.id)) return OK;
      const earlier = queuedChoice(question);
      if (earlier === -1 && pendingFull()) return fail(409, QUEUE_FULL);
      question.answer = { option: option.id };
      doc.thread.push({ role: "user", text: option.label, at: now() });
      const entry = `${choicePrefix(question)}${option.label}`;
      if (earlier === -1) {
        queue(entry);
      } else {
        doc.pending[earlier] = entry;
        persist();
      }
      return OK;
    },

    reply(text): Answer<object> {
      const said = text.trim();
      if (said === "") return fail(400, "Say what to change.");
      if (said.length > REPLY_MAX) return fail(413, "The reply is too long.");
      if (doc.status !== "planned") return fail(409, "Replies go to Claude once it has a plan.");
      if (pendingFull()) return fail(409, QUEUE_FULL);
      doc.thread.push({ role: "user", text: said, at: now() });
      queue(said);
      return OK;
    },

    setAnswer(id, value): Answer<object> {
      if (questionById(id) === null) return fail(404, "No such question.");
      if (value === null) {
        delete doc.answers[id];
        persist();
        return OK;
      }
      if (Object.is(id, "data.entities") && doc.working) return fail(409, UPDATING);
      const normalized = normalizeAnswer(id, value);
      if (normalized === null) return fail(400, "That answer does not fit the question.");
      doc.answers[id] = normalized;
      if (Object.is(id, "data.entities") && doc.lists !== null && Array.isArray(normalized)) {
        const names = normalized;
        const kept = doc.lists.entities.filter((e) => names.includes(e.name));
        for (const name of names) {
          if (!kept.some((e) => Object.is(e.name, name))) {
            kept.push({ name, fields: [], relations: [] });
          }
        }
        const remaining = new Set(names);
        doc.lists.entities = names
          .map((name) => kept.find((e) => Object.is(e.name, name)))
          .filter((e) => e !== undefined)
          .map((e) => ({ ...e, relations: e.relations.filter((r) => remaining.has(r.entity)) }));
      }
      persist();
      return OK;
    },

    edit(input): Answer<object> {
      if (doc.status === "start" || doc.status === "planning") {
        return fail(409, "There is no blueprint to edit yet.");
      }
      // The turn's plan replaces the blueprint when it lands, so an edit now would be lost.
      if (doc.working) return fail(409, UPDATING);
      const lists = materialize();
      const surfaces = (resolvedOf(doc).values.surfaces ?? []) as Surface[];
      if (input.kind === "route") {
        const at =
          input.key === null ? -1 : lists.routes.findIndex((r) => Object.is(r.path, input.key));
        if (input.key !== null && at === -1) return fail(404, "No such page.");
        if (input.value === null) {
          lists.routes.splice(at, 1);
        } else {
          const route = validateRoute(input.value, surfaces);
          if (!route.ok) return fail(400, route.errors.join("; "));
          const clash = lists.routes.findIndex((r) => Object.is(r.path, route.value.path));
          if (clash !== -1 && clash !== at)
            return fail(409, `${route.value.path} is already a page.`);
          if (at === -1) lists.routes.push(route.value);
          else lists.routes[at] = route.value;
        }
      } else if (input.kind === "entity") {
        const at =
          input.key === null ? -1 : lists.entities.findIndex((e) => Object.is(e.name, input.key));
        if (input.key !== null && at === -1) return fail(404, "No such entity.");
        const old = at === -1 ? null : (lists.entities[at]?.name ?? null);
        if (input.value === null) {
          lists.entities.splice(at, 1);
          for (const entity of lists.entities) {
            entity.relations = entity.relations.filter((r) => !Object.is(r.entity, old));
          }
        } else {
          const others = lists.entities.filter((_, i) => i !== at).map((e) => e.name);
          const entity = validateEntity(input.value, others);
          if (!entity.ok) return fail(400, entity.errors.join("; "));
          if (others.includes(entity.value.name)) {
            return fail(409, `${entity.value.name} is already an entity.`);
          }
          if (at === -1) lists.entities.push(entity.value);
          else lists.entities[at] = entity.value;
          if (old !== null && !Object.is(old, entity.value.name)) {
            for (const other of lists.entities) {
              for (const relation of other.relations) {
                if (Object.is(relation.entity, old)) relation.entity = entity.value.name;
              }
            }
          }
        }
        doc.answers["data.entities"] = lists.entities.map((e) => e.name);
      } else {
        const at =
          input.key === null ? -1 : lists.flows.findIndex((f) => Object.is(f.name, input.key));
        if (input.key !== null && at === -1) return fail(404, "No such flow.");
        if (input.value === null) {
          lists.flows.splice(at, 1);
        } else {
          const flow = validateFlow(input.value);
          if (!flow.ok) return fail(400, flow.errors.join("; "));
          const clash = lists.flows.findIndex((f) => Object.is(f.name, flow.value.name));
          if (clash !== -1 && clash !== at)
            return fail(409, `${flow.value.name} is already a flow.`);
          if (at === -1) lists.flows.push(flow.value);
          else lists.flows[at] = flow.value;
        }
      }
      persist();
      return OK;
    },

    rename(name): Answer<object> {
      const text = name.trim();
      if (text === "" || text.length > NAME_MAX) return fail(400, "Name the app in a few words.");
      doc.appName = text;
      doc.appNameEdited = true;
      persist();
      return OK;
    },

    async build(): Promise<BuildAnswer> {
      if (doc.status === "start" || doc.status === "planning") {
        return fail(409, "There is no plan to build yet.");
      }
      const issues = planIssues(doc);
      if (issues.length > 0) return { ok: true, ready: false, issues, message: null };
      const handoff = await (options.handOff ?? savedOnly)(doc);
      if (!handoff.ok) return handoff;
      doc.status = "handoff";
      doc.handoff = { at: now(), message: handoff.message };
      persist();
      return { ok: true, ready: true, issues: [], message: handoff.message };
    },

    reopen(): Answer<object> {
      if (doc.status !== "handoff") return fail(409, "The plan is open already.");
      doc.status = doc.revision > 0 ? "planned" : "manual";
      doc.handoff = null;
      persist();
      return OK;
    },

    replace(next): Answer<object> {
      if (doc.working || current !== null) return fail(409, UPDATING);
      const checked = validatePlanDoc(structuredClone(next) as unknown);
      if (checked === null) return fail(400, "That plan is not valid.");
      doc = checked;
      lastTurnFailed = false;
      persist();
      return OK;
    },

    retry(): Answer<object> {
      if (doc.pending.length === 0) return fail(409, "Nothing is waiting for Claude.");
      lastTurnFailed = false;
      schedule(pump);
      return OK;
    },

    reset(): Answer<object> {
      generation += 1;
      current?.stop();
      current = null;
      inFlight = 0;
      doc = emptyPlanDoc();
      lastTurnFailed = false;
      rmSync(planFile(root), { force: true });
      rmSync(join(root, ATTACHMENTS_DIR), { recursive: true, force: true });
      options.broadcast({ type: "plan", plan: doc, issues: planIssues(doc) });
      return OK;
    },

    async attach(input): Promise<Answer<{ attachment: PlanAttachment }>> {
      if (doc.status !== "start") return fail(409, "Attach files before you start.");
      if (doc.attachments.length >= ATTACHMENTS_MAX) {
        return fail(409, `At most ${ATTACHMENTS_MAX} attachments.`);
      }
      const name = cleanName(input.name);
      const ext = imageExt(input.bytes);
      const textual =
        /^text\//.test(input.type) || /\.(md|markdown|txt|json|csv|ya?ml)$/i.test(name);
      let kind: "text" | "image";
      let fileExt: string;
      if (input.type.startsWith("image/") || (ext !== null && !textual)) {
        if (ext === null) return fail(415, "That image is not a PNG, JPEG, GIF or WebP.");
        if (input.bytes.length > IMAGE_ATTACHMENT_MAX) return fail(413, "Images up to 5 MB.");
        kind = "image";
        fileExt = ext;
      } else if (textual) {
        if (input.bytes.length > TEXT_ATTACHMENT_MAX) return fail(413, "Text files up to 200 KB.");
        if (input.bytes.includes(0)) return fail(415, "That file is not text.");
        try {
          new TextDecoder("utf-8", { fatal: true }).decode(input.bytes);
        } catch {
          return fail(415, "That file is not UTF-8 text.");
        }
        kind = "text";
        fileExt = "txt";
      } else {
        return fail(415, "Attach a text spec (.md, .txt) or an image of a sketch.");
      }
      const id = randomBytes(8).toString("hex");
      const attachment: PlanAttachment = {
        id,
        name: kind === "image" ? name.replace(/\.[^.]*$/, "") + `.${fileExt}` : name,
        kind,
        bytes: input.bytes.length,
      };
      try {
        writeAttachment(root, attachmentFile(attachment), input.bytes);
      } catch (error) {
        return fail(409, messageOf(error));
      }
      doc.attachments.push(attachment);
      persist();
      return { ok: true, attachment };
    },

    detach(id): Answer<object> {
      const attachment = doc.attachments.find((a) => Object.is(a.id, id));
      if (attachment === undefined) return fail(404, "No such attachment.");
      if (doc.status !== "start") return fail(409, "Attachments are fixed once you start.");
      try {
        rmSync(appPath(root, `${ATTACHMENTS_DIR}/${attachmentFile(attachment)}`), { force: true });
      } catch (error) {
        return fail(409, messageOf(error));
      }
      doc.attachments = doc.attachments.filter((a) => a !== attachment);
      persist();
      return OK;
    },

    stop(): boolean {
      if (current === null) return false;
      stopRequested = true;
      current.stop();
      return true;
    },

    async settled(): Promise<void> {
      // A task can schedule another (a reply during a turn), so wait until the chain stops growing.
      for (;;) {
        const seen = idle;
        await seen;
        if (Object.is(seen, idle)) return;
      }
    },

    async shutdown(): Promise<void> {
      current?.stop();
      await Promise.race([idle, Bun.sleep(3_000)]);
    },

    stopNow(): void {
      current?.stop();
    },
  };
}
