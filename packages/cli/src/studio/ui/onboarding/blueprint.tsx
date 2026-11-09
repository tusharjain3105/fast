// The live blueprint beside the onboarding conversation (PRD-154 step 3): pages by surface, the
// data and its relations, flows, what is built in, and production readiness. It follows the plan
// as answers come in; what the latest planning turn added is marked new and flashes once. Any
// item opens a small editor above the views to change or remove it.

import { compute, state } from "@fast/core";

import { view } from "../shared";
import {
  CAPABILITIES,
  type Capability,
  categoryInfo,
  QUESTIONS,
  type Surface,
  SURFACES,
} from "./graph";
import {
  type Blueprint,
  blueprintOf,
  FIELD_TYPES,
  type PlanDoc,
  type PlanEntity,
  type PlanFlow,
  type PlanRoute,
  RELATION_KINDS,
  resolvedOf,
} from "./plan";
import { act, issues, planNow } from "./state";

type Tab = "map" | "data" | "flows";
const tab = state<Tab>("map");

type Editing =
  | { kind: "route"; key: string | null; surface: Surface }
  | { kind: "entity"; key: string | null }
  | { kind: "flow"; key: string | null }
  | { kind: "capabilities" };

const editing = state<Editing | null>(null);
// The editor's fields, as text; what each holds depends on the kind.
const draftA = state("");
const draftB = state("");
const draftC = state("");
const draftD = state("");
const editError = state<string | null>(null);

/** Edits wait while a planning turn runs: its plan replaces the blueprint when it lands. */
function updating(): boolean {
  return planNow()?.working === true;
}

/** The plan revision whose new items already flashed, so a re-render does not flash them again. */
let flashed = -1;

const SURFACE_TONE: Record<Surface, string> = {
  public: "sig",
  app: "srv",
  admin: "ink",
  api: "ink",
};

const SURFACE_TITLE: Record<Surface, string> = {
  public: "Public site",
  app: "Signed in",
  admin: "Admin",
  api: "Public API",
};

function label(list: readonly { id: string; label: string }[], id: string): string {
  return list.find((item) => Object.is(item.id, id))?.label ?? id;
}

// ---------------------------------------------------------------------------
// Opening the editor
// ---------------------------------------------------------------------------

function fieldsText(entity: PlanEntity): string {
  return entity.fields
    .map((f) => `${f.name}: ${f.type}${f.required ? ", required" : ""}`)
    .join("\n");
}

function relationsText(entity: PlanEntity): string {
  return entity.relations.map((r) => `${r.kind} ${r.entity}`).join("\n");
}

function openRoute(route: PlanRoute | null, surface: Surface): void {
  if (updating()) return;
  editError.value = null;
  draftA.value = route?.path ?? "/";
  draftB.value = route?.purpose ?? "";
  draftC.value = route?.surface ?? surface;
  draftD.value = route?.kind ?? (surface === "api" ? "api" : "page");
  editing.value = { kind: "route", key: route?.path ?? null, surface };
}

function openEntity(entity: PlanEntity | null): void {
  if (updating()) return;
  editError.value = null;
  draftA.value = entity?.name ?? "";
  draftB.value = entity === null ? "name: text, required" : fieldsText(entity);
  draftC.value = entity === null ? "" : relationsText(entity);
  editing.value = { kind: "entity", key: entity?.name ?? null };
  tab.value = "data";
}

function openFlow(flow: PlanFlow | null): void {
  if (updating()) return;
  editError.value = null;
  draftA.value = flow?.name ?? "";
  draftB.value = flow?.purpose ?? "";
  draftC.value = flow?.steps.join("\n") ?? "";
  editing.value = { kind: "flow", key: flow?.name ?? null };
  tab.value = "flows";
}

function lines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/** `title: text, required` per line; null with the first line that does not read. */
export function parseFields(text: string): PlanEntity["fields"] | string {
  const fields: PlanEntity["fields"] = [];
  for (const line of lines(text)) {
    const match = /^([A-Za-z][A-Za-z0-9]*)\s*:\s*([a-z]+)\s*(,\s*required)?$/.exec(line);
    if (match === null || !(FIELD_TYPES as readonly string[]).includes(match[2] as string)) {
      return `"${line}" should read like "title: text, required" (types: ${FIELD_TYPES.join(", ")}).`;
    }
    fields.push({
      name: match[1] as string,
      type: match[2] as PlanEntity["fields"][number]["type"],
      required: match[3] !== undefined,
    });
  }
  return fields;
}

export function parseRelations(text: string): PlanEntity["relations"] | string {
  const relations: PlanEntity["relations"] = [];
  for (const line of lines(text)) {
    const match = /^([a-z-]+)\s+([A-Za-z][A-Za-z0-9]*)$/.exec(line);
    if (match === null || !(RELATION_KINDS as readonly string[]).includes(match[1] as string)) {
      return `"${line}" should read like "belongs-to Lot" (${RELATION_KINDS.join(", ")}).`;
    }
    relations.push({
      kind: match[1] as PlanEntity["relations"][number]["kind"],
      entity: match[2] as string,
    });
  }
  return relations;
}

async function save(remove: boolean): Promise<void> {
  const open = editing.value;
  if (open === null) return;
  editError.value = null;
  if (open.kind === "capabilities") {
    editing.value = null;
    return;
  }
  let value: unknown = null;
  if (!remove && open.kind === "route") {
    value = {
      path: draftA.value.trim(),
      purpose: draftB.value,
      surface: draftC.value,
      kind: draftD.value,
    };
  } else if (!remove && open.kind === "entity") {
    const fields = parseFields(draftB.value);
    const relations = parseRelations(draftC.value);
    if (typeof fields === "string" || typeof relations === "string") {
      editError.value = typeof fields === "string" ? fields : (relations as string);
      return;
    }
    value = { name: draftA.value.trim(), fields, relations };
  } else if (!remove) {
    value = { name: draftA.value.trim(), purpose: draftB.value, steps: lines(draftC.value) };
  }
  const answer = await act("edit", { kind: open.kind, key: open.key, value });
  if (answer !== null) editing.value = null;
}

async function toggleCapability(doc: PlanDoc, id: Capability): Promise<void> {
  const current = (resolvedOf(doc).values.capabilities ?? []) as string[];
  const next = current.includes(id) ? current.filter((c) => c !== id) : [...current, id];
  await act("setting", { id: "capabilities", value: next });
}

// ---------------------------------------------------------------------------
// The editor card
// ---------------------------------------------------------------------------

function Field({
  id,
  name,
  value,
  multiline,
  hint,
}: {
  id: string;
  name: string;
  value: ReturnType<typeof state<string>>;
  multiline?: boolean;
  hint?: string;
}): Node {
  return (
    <div className="ob-field">
      <label for={id}>{name}</label>
      {multiline === true
        ? ((
            <textarea
              id={id}
              rows={4}
              spellcheck={false}
              value={value.value}
              onInput={(event: Event) => {
                value.value = (event.currentTarget as HTMLTextAreaElement).value;
              }}
            />
          ) as Node)
        : ((
            <input
              id={id}
              type="text"
              spellcheck={false}
              value={value.value}
              onInput={(event: Event) => {
                value.value = (event.currentTarget as HTMLInputElement).value;
              }}
            />
          ) as Node)}
      {hint === undefined ? "" : ((<span className="ob-hint">{hint}</span>) as Node)}
    </div>
  ) as Node;
}

function Editor(): Node {
  return view(
    // The plan only for the capability toggles: a plan update must not rebuild a form being typed in.
    () =>
      [
        editing.value,
        editing.value?.kind === "capabilities" ? planNow() : null,
        editError.value,
      ] as const,
    ([open, _plan, error]) => {
      const doc = planNow();
      if (open === null || doc === null) return null;
      const surfaces = (resolvedOf(doc).values.surfaces ?? []) as Surface[];
      let title: string;
      let body: Node[];
      if (open.kind === "capabilities") {
        const ticked = (resolvedOf(doc).values.capabilities ?? []) as string[];
        title = "Built in";
        body = [
          (
            <div className="ob-toggles" role="group" aria-label="Capabilities">
              {CAPABILITIES.map(
                (c) =>
                  (
                    <button
                      type="button"
                      className="ob-toggle"
                      aria-pressed={ticked.includes(c.id) ? "true" : "false"}
                      onClick={() => void toggleCapability(doc, c.id)}
                    >
                      {c.label}
                    </button>
                  ) as Node,
              )}
            </div>
          ) as Node,
        ];
      } else if (open.kind === "route") {
        title = open.key === null ? "Add a page" : `Page ${open.key}`;
        body = [
          Field({
            id: "ob-edit-path",
            name: "Path",
            value: draftA,
            hint: "Params in brackets: /lots/[id]",
          }),
          Field({ id: "ob-edit-purpose", name: "What it is for", value: draftB }),
          (
            <div className="ob-field">
              <label for="ob-edit-surface">Surface</label>
              <select id="ob-edit-surface" bind:value={draftC}>
                {surfaces.map((s) => (<option value={s}>{SURFACE_TITLE[s]}</option>) as Node)}
              </select>
            </div>
          ) as Node,
          (
            <div className="ob-field">
              <label for="ob-edit-kind">Kind</label>
              <select id="ob-edit-kind" bind:value={draftD}>
                <option value="page">Page</option>
                <option value="api">API route</option>
              </select>
            </div>
          ) as Node,
        ];
      } else if (open.kind === "entity") {
        title = open.key === null ? "Add an entity" : open.key;
        body = [
          Field({ id: "ob-edit-name", name: "Name", value: draftA, hint: "PascalCase, singular" }),
          Field({
            id: "ob-edit-fields",
            name: "Fields",
            value: draftB,
            multiline: true,
            hint: `One per line: title: text, required. Types: ${FIELD_TYPES.join(", ")}`,
          }),
          Field({
            id: "ob-edit-relations",
            name: "Relations",
            value: draftC,
            multiline: true,
            hint: `One per line: belongs-to Lot (${RELATION_KINDS.join(", ")})`,
          }),
        ];
      } else {
        title = open.key === null ? "Add a flow" : open.key;
        body = [
          Field({ id: "ob-edit-name", name: "Name", value: draftA }),
          Field({ id: "ob-edit-purpose", name: "What it is for", value: draftB }),
          Field({
            id: "ob-edit-steps",
            name: "Steps",
            value: draftC,
            multiline: true,
            hint: "One per line",
          }),
        ];
      }
      const removable = open.kind !== "capabilities" && open.key !== null;
      return (
        <div className="ob-editor" role="region" aria-label={`Edit: ${title}`}>
          <div className="ob-editor-head">
            <h3>{title}</h3>
          </div>
          {body}
          {error === null
            ? ""
            : ((
                <p className="ob-error" role="alert">
                  {error}
                </p>
              ) as Node)}
          <div className="ob-row">
            {open.kind === "capabilities"
              ? ((
                  <button
                    type="button"
                    className="wb-btn wb-btn-primary"
                    onClick={() => (editing.value = null)}
                  >
                    Done
                  </button>
                ) as Node)
              : ((
                  <button
                    type="button"
                    className="wb-btn wb-btn-primary"
                    onClick={() => void save(false)}
                  >
                    Save
                  </button>
                ) as Node)}
            {removable
              ? ((
                  <button
                    type="button"
                    className="wb-btn wb-btn-danger"
                    onClick={() => void save(true)}
                  >
                    Remove
                  </button>
                ) as Node)
              : ""}
            {open.kind === "capabilities"
              ? ""
              : ((
                  <button type="button" className="wb-btn" onClick={() => (editing.value = null)}>
                    Cancel
                  </button>
                ) as Node)}
          </div>
        </div>
      ) as Node;
    },
  ) as unknown as Node;
}

// ---------------------------------------------------------------------------
// The views
// ---------------------------------------------------------------------------

function freshClass(isFresh: boolean, flash: boolean, base: string): string {
  if (!isFresh) return base;
  return `${base} ob-fresh${flash ? " ob-flash" : ""}`;
}

function newTag(show: boolean): Node | string {
  return show ? ((<span className="ob-new">new</span>) as Node) : "";
}

function MapView(doc: PlanDoc, blueprint: Blueprint, flash: boolean): Node {
  const surfaces = (resolvedOf(doc).values.surfaces ?? []) as Surface[];
  const columns = SURFACES.filter((s) => surfaces.includes(s.id)).map((s) => {
    const routes = blueprint.routes.filter((r) => Object.is(r.surface, s.id));
    return (
      <div className="ob-card ob-surface">
        <span className="ob-card-title" data-tone={SURFACE_TONE[s.id]}>
          {SURFACE_TITLE[s.id]}
        </span>
        <ul className="ob-routes">
          {routes.map((route) => {
            const isFresh = doc.fresh.routes.includes(route.path);
            return (
              <li>
                <button
                  type="button"
                  className={freshClass(isFresh, flash, "ob-item mono")}
                  title={route.purpose}
                  aria-label={`${route.path}, ${route.purpose}${isFresh ? ", new" : ""}. Edit`}
                  onClick={() => openRoute(route, s.id)}
                >
                  <span>{route.path}</span>
                  {route.kind === "api" ? ((<span className="ob-kind">api</span>) as Node) : ""}
                  {newTag(isFresh)}
                </button>
              </li>
            ) as Node;
          })}
        </ul>
        <button type="button" className="ob-add" onClick={() => openRoute(null, s.id)}>
          {`+ Add ${s.id === "api" ? "an endpoint" : "a page"}`}
        </button>
      </div>
    ) as Node;
  });
  const orphans = blueprint.routes.filter((r) => !surfaces.includes(r.surface));
  return (
    <div className="ob-views">
      <div className="ob-grid" data-count={String(columns.length)}>
        {columns}
      </div>
      {orphans.length === 0
        ? ""
        : ((
            <p className="ob-error">
              {`On a surface the app no longer has: ${orphans.map((r) => r.path).join(", ")}. Edit or remove them.`}
            </p>
          ) as Node)}
      <div className="ob-card">
        <span className="ob-card-title" data-tone="srv">
          Data
        </span>
        <div className="ob-chips">
          {blueprint.entities.length === 0
            ? ((<span className="ob-muted">No entities yet</span>) as Node)
            : blueprint.entities.map((entity) => {
                const isFresh = doc.fresh.entities.includes(entity.name);
                return (
                  <button
                    type="button"
                    className={freshClass(isFresh, flash, "ob-entity mono")}
                    aria-label={`${entity.name}${isFresh ? ", new" : ""}. Edit`}
                    onClick={() => openEntity(entity)}
                  >
                    {entity.name}
                    {newTag(isFresh)}
                  </button>
                ) as Node;
              })}
        </div>
      </div>
      <div className="ob-grid" data-count="2">
        <BuiltIn doc={doc} />
        <Readiness doc={doc} />
      </div>
    </div>
  ) as Node;
}

function relationText(kind: string, entity: string): string {
  if (kind === "belongs-to") return `belongs to ${entity}`;
  if (kind === "has-many") return `has many ${entity}`;
  return `many to many ${entity}`;
}

function DataView(doc: PlanDoc, blueprint: Blueprint, flash: boolean): Node {
  return (
    <div className="ob-views">
      <div className="ob-entities">
        {blueprint.entities.map((entity) => {
          const isFresh = doc.fresh.entities.includes(entity.name);
          return (
            <button
              type="button"
              className={freshClass(isFresh, flash, "ob-card ob-entity-card")}
              aria-label={`Entity ${entity.name}${isFresh ? ", new" : ""}. Edit`}
              onClick={() => openEntity(entity)}
            >
              <span className="ob-entity-name mono">
                {entity.name}
                {newTag(isFresh)}
              </span>
              {entity.fields.length === 0
                ? ((<span className="ob-muted">Fields are decided when it is built</span>) as Node)
                : ((
                    <ul className="ob-fields">
                      {entity.fields.map(
                        (f) =>
                          (
                            <li>
                              <span className="mono">{f.name}</span>
                              <span className="ob-muted mono">{`${f.type}${f.required ? "" : "?"}`}</span>
                            </li>
                          ) as Node,
                      )}
                    </ul>
                  ) as Node)}
              {entity.relations.length === 0
                ? ""
                : ((
                    <span className="ob-relations">
                      {entity.relations.map((r) => relationText(r.kind, r.entity)).join(" · ")}
                    </span>
                  ) as Node)}
            </button>
          ) as Node;
        })}
      </div>
      <button type="button" className="ob-add" onClick={() => openEntity(null)}>
        + Add an entity
      </button>
    </div>
  ) as Node;
}

function FlowsView(doc: PlanDoc, blueprint: Blueprint, flash: boolean): Node {
  return (
    <div className="ob-views">
      {blueprint.flows.length === 0
        ? ((
            <p className="ob-muted">
              No flows yet. A flow is a multi-step path: checkout, listing an item.
            </p>
          ) as Node)
        : blueprint.flows.map((flow) => {
            const isFresh = doc.fresh.flows.includes(flow.name);
            return (
              <button
                type="button"
                className={freshClass(isFresh, flash, "ob-card ob-flow")}
                aria-label={`Flow ${flow.name}${isFresh ? ", new" : ""}. Edit`}
                onClick={() => openFlow(flow)}
              >
                <span className="ob-entity-name">
                  {flow.name}
                  {newTag(isFresh)}
                </span>
                <span className="ob-muted">{flow.purpose}</span>
                <ol className="ob-steps">{flow.steps.map((step) => (<li>{step}</li>) as Node)}</ol>
              </button>
            ) as Node;
          })}
      <button type="button" className="ob-add" onClick={() => openFlow(null)}>
        + Add a flow
      </button>
    </div>
  ) as Node;
}

function capabilityLine(doc: PlanDoc, id: Capability): string {
  const values = resolvedOf(doc).values;
  const listOf = (key: string): string[] =>
    Array.isArray(values[key]) ? (values[key] as string[]) : [];
  const authMethods = QUESTIONS.find((q) => q.id === "auth.methods")?.options ?? [];
  const payModels = QUESTIONS.find((q) => q.id === "payments.model")?.options ?? [];
  if (id === "auth") {
    return `Sign-in: ${listOf("auth.methods")
      .map((m) => label(authMethods, m).toLowerCase())
      .join(", ")}`;
  }
  if (id === "roles") return `Roles: ${listOf("roles.list").join(", ")}`;
  if (id === "payments")
    return `Payments: ${label(payModels, String(values["payments.model"] ?? "")).toLowerCase()}`;
  if (id === "i18n") return `Languages: ${listOf("i18n.locales").join(", ")}`;
  return label(CAPABILITIES, id);
}

function BuiltIn({ doc }: { doc: PlanDoc }): Node {
  const ticked = (resolvedOf(doc).values.capabilities ?? []) as Capability[];
  const assumed = doc.assumptions;
  return (
    <div className="ob-card">
      <div className="ob-card-head">
        <span className="ob-card-title" data-tone="ink">
          Built in
        </span>
        <button
          type="button"
          className="ob-link"
          aria-label="Change what is built in"
          onClick={() => (editing.value = { kind: "capabilities" })}
        >
          Change
        </button>
      </div>
      {ticked.length === 0
        ? ((<span className="ob-muted">Nothing ticked</span>) as Node)
        : ((
            <ul className="ob-lines">
              {ticked.map((id) => (<li>{capabilityLine(doc, id)}</li>) as Node)}
            </ul>
          ) as Node)}
      {assumed.length === 0
        ? ""
        : ((
            <details className="ob-assumed">
              <summary>{`${assumed.length} assumption${assumed.length === 1 ? "" : "s"} by Claude`}</summary>
              <ul>{assumed.map((a) => (<li>{a}</li>) as Node)}</ul>
            </details>
          ) as Node)}
    </div>
  ) as Node;
}

function Readiness({ doc }: { doc: PlanDoc }): Node {
  const values = resolvedOf(doc).values;
  const rows: { text: string; tone: "ok" | "wait" | "muted" | "err" }[] = [
    { text: "Security defaults on: CSP, CSRF, typed env", tone: "ok" },
    {
      text:
        values.deploy === "none"
          ? "Deploy: not set up yet"
          : "Deploy: Docker, CI and a health check",
      tone: values.deploy === "none" ? "muted" : "ok",
    },
    {
      text: `Database: ${values["data.store"] === "postgres" ? "Postgres" : "SQLite"}`,
      tone: "ok",
    },
  ];
  if (values.seo !== undefined) {
    rows.push({
      text: values.seo === "on" ? "SEO: titles, sitemap, previews" : "SEO: off",
      tone: values.seo === "on" ? "ok" : "muted",
    });
  }
  for (const q of doc.questions) {
    if (q.answer === null)
      rows.push({ text: `${q.question} Waiting on your answer`, tone: "wait" });
    else if ("later" in q.answer) {
      const rec = q.options.find((o) => Object.is(o.id, q.recommended))?.label ?? q.recommended;
      rows.push({ text: `${q.question} Later; for now: ${rec}`, tone: "muted" });
    }
  }
  for (const issue of issues.value) rows.push({ text: issue, tone: "err" });
  rows.push({ text: "Domain: set when you deploy", tone: "muted" });
  return (
    <div className="ob-card">
      <span className="ob-card-title" data-tone="ink">
        Production readiness
      </span>
      <ul className="ob-lines">
        {rows.map((row) => (<li data-tone={row.tone}>{row.text}</li>) as Node)}
      </ul>
    </div>
  ) as Node;
}

const TABS: { id: Tab; label: string }[] = [
  { id: "map", label: "Map" },
  { id: "data", label: "Data" },
  { id: "flows", label: "Flows" },
];

export function BlueprintPane(): Node {
  return (
    <section className="ob-blueprint" aria-label="Live blueprint">
      <div className="ob-blueprint-head">
        <div className="ob-row">
          <h2>Blueprint</h2>
          <span className="ob-muted">updates as you talk; click anything to change it</span>
        </div>
        <div className="ob-tabs" role="tablist" aria-label="Blueprint views">
          {TABS.map(
            (t) =>
              (
                <button
                  type="button"
                  role="tab"
                  aria-selected={compute(() => (Object.is(tab.value, t.id) ? "true" : "false"))}
                  onClick={() => (tab.value = t.id)}
                >
                  {t.label}
                </button>
              ) as Node,
          )}
        </div>
      </div>
      {view(
        () => planNow()?.working === true,
        (busy) => {
          if (busy) editing.value = null;
          return busy
            ? ((
                <p className="ob-updating" role="status">
                  Claude is updating the plan. Editing opens again when it is done.
                </p>
              ) as Node)
            : null;
        },
      )}
      <Editor />
      {view(
        () => [planNow(), tab.value, issues.value] as const,
        ([doc, current]) => {
          if (doc === null) return null;
          const blueprint = blueprintOf(doc);
          const flash = doc.revision !== flashed && doc.revision > 1;
          queueMicrotask(() => {
            flashed = doc.revision;
          });
          if (current === "data") return DataView(doc, blueprint, flash);
          if (current === "flows") return FlowsView(doc, blueprint, flash);
          return MapView(doc, blueprint, flash);
        },
      )}
    </section>
  ) as Node;
}

/** The blueprint before Claude's first plan: the parts it will fill. */
export function BlueprintPending(): Node {
  return (
    <section className="ob-blueprint" aria-label="Live blueprint">
      <div className="ob-blueprint-head">
        <div className="ob-row">
          <h2>Blueprint</h2>
          <span className="ob-muted">appears as Claude reads your description</span>
        </div>
      </div>
      <div className="ob-grid" data-count="3">
        {["Public site", "Signed in", "Admin"].map(
          (title) =>
            (
              <div className="ob-card ob-skeleton" aria-hidden="true">
                <span className="ob-card-title">{title}</span>
                <span />
                <span />
                <span />
              </div>
            ) as Node,
        )}
      </div>
    </section>
  ) as Node;
}

export function summaryOf(doc: PlanDoc): string {
  const blueprint = blueprintOf(doc);
  const values = resolvedOf(doc).values;
  const pages = blueprint.routes.length;
  return `${pages} page${pages === 1 ? "" : "s"}, ${blueprint.entities.length} entities, ${blueprint.flows.length} flows; ${categoryInfo(String(values.category)).label.toLowerCase()}`;
}
