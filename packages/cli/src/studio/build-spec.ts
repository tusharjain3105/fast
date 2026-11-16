// PRD-154 step 4: the plan as a build takes it. plan.json is a file anything can edit and Claude
// wrote much of it, so every value that reaches code generation (the app's name, entity and
// field names, route paths, roles) passes ui/code-names.ts again here, at the build boundary,
// whatever the plan validator said earlier. A plan with any such problem is not built.

import {
  appTitleProblem,
  entityNameProblem,
  fieldNameProblem,
  packageName,
  parseRoutePath,
  roleName,
} from "./ui/code-names";
import { categoryInfo, type Surface } from "./ui/onboarding/graph";
import {
  blueprintOf,
  type PlanDoc,
  type PlanEntity,
  type PlanFlow,
  planIssues,
  type PlanRoute,
  resolvedOf,
} from "./ui/onboarding/plan";

const PASCAL = /^[A-Z][A-Za-z0-9]*$/;
const CAMEL = /^[a-z][A-Za-z0-9]*$/;
const MAX_ROLES = 8;

export interface BuildSpec {
  appName: string;
  /** package.json's name, the Docker image's and the CI job's. */
  packageName: string;
  description: string;
  surfaces: Surface[];
  category: string;
  capabilities: string[];
  auth: boolean;
  /** One dev user each, when the app has auth. */
  roles: string[];
  tailwind: boolean;
  seo: boolean;
  deploy: boolean;
  database: "sqlite" | "postgres";
  payments: string | null;
  entities: PlanEntity[];
  routes: PlanRoute[];
  flows: PlanFlow[];
  /** The domain questions the user answered, and the ones left for later. */
  decisions: { question: string; answer: string }[];
  later: string[];
  assumptions: string[];
}

export type SpecResult = { ok: true; spec: BuildSpec } | { ok: false; errors: string[] };

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function one(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** `fallbackName` names an app the plan left unnamed (the forms path): the folder's name. */
export function buildSpecOf(doc: PlanDoc, fallbackName = ""): SpecResult {
  const errors: string[] = [...planIssues(doc)];
  const values = resolvedOf(doc).values;
  const blueprint = blueprintOf(doc);
  const title = (doc.appName ?? fallbackName).trim();
  const titleProblem = appTitleProblem(title);
  if (titleProblem !== null) errors.push(titleProblem);
  const pkg = titleProblem === null ? packageName(title) : null;
  if (titleProblem === null && pkg === null) {
    errors.push(`${JSON.stringify(title)} gives no usable package name; rename the app.`);
  }

  const entityNames = new Set<string>();
  for (const entity of blueprint.entities) {
    const problem = PASCAL.test(entity.name)
      ? entityNameProblem(entity.name)
      : `${JSON.stringify(entity.name)} is not a PascalCase name`;
    if (problem !== null) errors.push(`Entity ${entity.name}: ${problem}`);
    if (entityNames.has(entity.name)) errors.push(`Entity ${entity.name} is listed twice.`);
    entityNames.add(entity.name);
    const fields = new Set<string>();
    for (const field of entity.fields) {
      const fieldProblem = CAMEL.test(field.name)
        ? fieldNameProblem(field.name)
        : `${JSON.stringify(field.name)} is not a camelCase name`;
      if (fieldProblem !== null) errors.push(`${entity.name}.${field.name}: ${fieldProblem}`);
      if (fields.has(field.name)) errors.push(`${entity.name}.${field.name} is listed twice.`);
      fields.add(field.name);
    }
  }
  for (const entity of blueprint.entities) {
    for (const relation of entity.relations) {
      if (!entityNames.has(relation.entity)) {
        errors.push(`${entity.name} relates to ${relation.entity}, which is not an entity.`);
      }
    }
  }
  const paths = new Set<string>();
  for (const route of blueprint.routes) {
    const parsed = parseRoutePath(route.path);
    if (typeof parsed === "string") errors.push(`Route ${route.path}: ${parsed}`);
    if (paths.has(route.path)) errors.push(`Route ${route.path} is listed twice.`);
    paths.add(route.path);
  }

  const capabilities = list(values.capabilities);
  const auth = capabilities.includes("auth");
  const rawRoles =
    values["roles.list"] === undefined
      ? [...categoryInfo(one(values.category)).roles]
      : list(values["roles.list"]);
  const roles: string[] = [];
  if (auth) {
    for (const raw of rawRoles) {
      const role = roleName(raw);
      if (role === null) errors.push(`Role ${JSON.stringify(raw)} cannot be a role name.`);
      else if (!roles.includes(role)) roles.push(role);
    }
    if (roles.length > MAX_ROLES) errors.push(`At most ${MAX_ROLES} roles.`);
  }

  if (errors.length > 0 || pkg === null) return { ok: false, errors };
  const decisions: { question: string; answer: string }[] = [];
  const later: string[] = [];
  for (const question of doc.questions) {
    if (question.answer === null || "later" in question.answer) {
      later.push(question.question);
      continue;
    }
    const answer = question.answer;
    const text =
      "option" in answer
        ? (question.options.find((o) => Object.is(o.id, answer.option))?.label ?? answer.option)
        : answer.text;
    decisions.push({ question: question.question, answer: text });
  }
  return {
    ok: true,
    spec: {
      appName: title,
      packageName: pkg,
      description: doc.description,
      surfaces: list(values.surfaces) as Surface[],
      category: one(values.category),
      capabilities,
      auth,
      roles,
      tailwind: one(values["look.ui"]) !== "plain",
      seo: one(values.seo) === "on",
      deploy: one(values.deploy) === "docker-ci",
      database: one(values["data.store"]) === "postgres" ? "postgres" : "sqlite",
      payments: capabilities.includes("payments") ? one(values["payments.model"]) || null : null,
      entities: blueprint.entities,
      routes: blueprint.routes,
      flows: blueprint.flows,
      decisions,
      later,
      assumptions: [...doc.assumptions],
    },
  };
}

/** What the person has to finish, known before anything is built. */
export function plannedLeftovers(spec: BuildSpec): string[] {
  const left: string[] = [];
  for (const question of spec.later) {
    left.push(`"${question}" was left for later, so the app uses a placeholder for it.`);
  }
  if (spec.payments !== null) {
    left.push(
      "Payments are not connected: checkout runs as a placeholder until you add a payment provider and its key.",
    );
  }
  if (spec.auth) {
    left.push(
      "Sign-in is the dev sign-in (a plain cookie with the user's email); move it to @fast/session before shipping.",
    );
  }
  if (spec.database === "postgres") {
    left.push(
      "The plan picked Postgres; the app is built on SQLite in development until you set it up.",
    );
  }
  if (spec.seo)
    left.push("Set server.origin and seo.description in fast.config.ts before shipping.");
  return left;
}
