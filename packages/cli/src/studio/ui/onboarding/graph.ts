// PRD-154 FR2: the onboarding question graph as data. Onboarding's forms, the plan Claude
// pre-fills and, later, Project settings all read this one module, so a question, its options,
// when it shows and what it defaults to live in exactly one place. Plain TypeScript with no
// imports at runtime: the server validates with it and the browser renders it.

import type { Blueprint, PlanEntity, PlanRoute } from "./plan";

export type Surface = "public" | "app" | "admin" | "api";
export type Category =
  | "saas"
  | "marketplace"
  | "ecommerce"
  | "social"
  | "community"
  | "publishing"
  | "news"
  | "streaming"
  | "education"
  | "fintech"
  | "travel"
  | "directory"
  | "docs"
  | "ai";
export type Capability =
  | "auth"
  | "payments"
  | "search"
  | "uploads"
  | "realtime"
  | "notifications"
  | "roles"
  | "i18n"
  | "maps"
  | "flows";

export interface Option {
  id: string;
  label: string;
  hint?: string;
}

export const SURFACES: readonly (Option & { id: Surface })[] = [
  { id: "public", label: "Public site", hint: "Pages anyone can open; search engines see them" },
  { id: "app", label: "Signed-in app", hint: "What people use after they sign in" },
  { id: "admin", label: "Admin area", hint: "For you and your team" },
  { id: "api", label: "Public API", hint: "For other apps, or your mobile app" },
];

export const CAPABILITIES: readonly (Option & { id: Capability })[] = [
  { id: "auth", label: "Sign-in and accounts" },
  { id: "payments", label: "Payments or subscriptions" },
  { id: "search", label: "Search" },
  { id: "uploads", label: "Uploads and media" },
  { id: "realtime", label: "Realtime updates" },
  { id: "notifications", label: "Notifications and email" },
  { id: "roles", label: "Roles and permissions" },
  { id: "i18n", label: "Several languages" },
  { id: "maps", label: "Maps and places" },
  { id: "flows", label: "Background flows" },
];

export interface CategoryInfo extends Option {
  id: Category;
  /** Capabilities a site of this kind almost always has (research-50-sites.md). */
  capabilities: readonly Capability[];
  entities: readonly string[];
  roles: readonly string[];
  payments: "one-time" | "subscriptions" | "marketplace";
}

export const CATEGORIES: readonly CategoryInfo[] = [
  {
    id: "saas",
    label: "SaaS or productivity",
    hint: "Notion, Slack, Linear",
    capabilities: ["auth", "payments", "notifications", "roles"],
    entities: ["Workspace", "Member", "Project", "Invite"],
    roles: ["owner", "member"],
    payments: "subscriptions",
  },
  {
    id: "marketplace",
    label: "Marketplace",
    hint: "eBay, Etsy, Airbnb",
    capabilities: ["auth", "payments", "search", "uploads", "notifications", "roles"],
    entities: ["Listing", "Seller", "Order", "Review", "Payment"],
    roles: ["buyer", "seller", "admin"],
    payments: "marketplace",
  },
  {
    id: "ecommerce",
    label: "E-commerce, one seller",
    hint: "A Shopify store",
    capabilities: ["auth", "payments", "search", "uploads"],
    entities: ["Product", "Cart", "Order", "Customer"],
    roles: ["customer", "admin"],
    payments: "one-time",
  },
  {
    id: "social",
    label: "Social network",
    hint: "Instagram, LinkedIn",
    capabilities: ["auth", "uploads", "realtime", "notifications"],
    entities: ["Profile", "Post", "Follow", "Message"],
    roles: ["member", "moderator"],
    payments: "subscriptions",
  },
  {
    id: "community",
    label: "Community or forum",
    hint: "Reddit, Stack Overflow",
    capabilities: ["auth", "search", "notifications", "roles"],
    entities: ["Post", "Comment", "Vote", "Report"],
    roles: ["member", "moderator", "admin"],
    payments: "subscriptions",
  },
  {
    id: "publishing",
    label: "Publishing or blog",
    hint: "Medium, Substack",
    capabilities: ["auth", "uploads", "search"],
    entities: ["Article", "Author", "Tag"],
    roles: ["writer", "editor"],
    payments: "subscriptions",
  },
  {
    id: "news",
    label: "News or media",
    hint: "NYTimes, BBC",
    capabilities: ["search", "uploads"],
    entities: ["Article", "Section", "Author"],
    roles: ["editor", "admin"],
    payments: "subscriptions",
  },
  {
    id: "streaming",
    label: "Media streaming",
    hint: "YouTube, Spotify",
    capabilities: ["auth", "payments", "uploads"],
    entities: ["Title", "Episode", "Subscription", "WatchProgress"],
    roles: ["viewer", "creator"],
    payments: "subscriptions",
  },
  {
    id: "education",
    label: "Education",
    hint: "Coursera, Duolingo",
    capabilities: ["auth", "payments", "notifications"],
    entities: ["Course", "Lesson", "Progress"],
    roles: ["student", "teacher"],
    payments: "one-time",
  },
  {
    id: "fintech",
    label: "Fintech",
    hint: "PayPal, a bank",
    capabilities: ["auth", "notifications", "roles"],
    entities: ["Account", "Transaction", "Statement"],
    roles: ["customer", "support"],
    payments: "one-time",
  },
  {
    id: "travel",
    label: "Travel or booking",
    hint: "Booking.com",
    capabilities: ["auth", "payments", "search", "maps", "i18n"],
    entities: ["Property", "Booking", "Guest", "Review"],
    roles: ["guest", "host"],
    payments: "one-time",
  },
  {
    id: "directory",
    label: "Directory or reviews",
    hint: "Yelp, IMDb",
    capabilities: ["auth", "search", "maps"],
    entities: ["Place", "Review", "Category"],
    roles: ["member", "owner"],
    payments: "one-time",
  },
  {
    id: "docs",
    label: "Docs or marketing site",
    hint: "stripe.com, a docs site",
    capabilities: ["search"],
    entities: ["Page"],
    roles: ["editor"],
    payments: "one-time",
  },
  {
    id: "ai",
    label: "AI app",
    hint: "ChatGPT, Claude.ai",
    capabilities: ["auth", "payments", "realtime"],
    entities: ["Conversation", "Message", "Usage"],
    roles: ["member", "admin"],
    payments: "subscriptions",
  },
];

export function categoryInfo(id: string): CategoryInfo {
  return CATEGORIES.find((c) => Object.is(c.id, id)) ?? (CATEGORIES[0] as CategoryInfo);
}

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

export type AnswerValue = string | string[];
export type Answers = Record<string, AnswerValue>;
export type AnswerSource = "you" | "claude" | "default";

export type QuestionGroup = "app" | "auth" | "payments" | "data" | "seo" | "look" | "deploy";

export interface Question {
  id: string;
  label: string;
  help?: string;
  group: QuestionGroup;
  /** multi and list are string arrays; single and text are strings. */
  kind: "single" | "multi" | "text" | "list";
  options?: readonly Option[];
  /** Earlier questions this one's visibility or default reads. */
  dependsOn: readonly string[];
  when?: (values: Answers) => boolean;
  defaultValue: (values: Answers) => AnswerValue;
  /** A requirement the answer has to meet before the plan can be built. */
  check?: (value: AnswerValue, values: Answers) => string | null;
}

function list(values: Answers, id: string): string[] {
  const value = values[id];
  return Array.isArray(value) ? value : [];
}

function one(values: Answers, id: string): string {
  const value = values[id];
  return typeof value === "string" ? value : "";
}

function has(values: Answers, id: string, item: string): boolean {
  return list(values, id).includes(item);
}

const PATH = /^\/[A-Za-z0-9\-._~/[\]]*$/;

function pathCheck(value: AnswerValue): string | null {
  return typeof value === "string" && PATH.test(value) ? null : "Write a path such as /login.";
}

function inCapabilityOrder(items: Iterable<string>): Capability[] {
  const set = new Set(items);
  return CAPABILITIES.map((c) => c.id).filter((id) => set.has(id));
}

export const QUESTIONS: readonly Question[] = [
  {
    id: "surfaces",
    label: "What does the app have?",
    help: "Pick every part it needs. Most apps have more than one.",
    group: "app",
    kind: "multi",
    options: SURFACES,
    dependsOn: [],
    defaultValue: () => ["public", "app"],
    check: (value) =>
      Array.isArray(value) && value.length > 0 ? null : "Pick at least one part of the app.",
  },
  {
    id: "category",
    label: "What kind of app is it?",
    help: "It picks the capabilities and starter data below; change any of them.",
    group: "app",
    kind: "single",
    options: CATEGORIES,
    dependsOn: [],
    defaultValue: () => "saas",
  },
  {
    id: "capabilities",
    label: "What should be built in?",
    help: "Ticked for the kind of app you picked.",
    group: "app",
    kind: "multi",
    options: CAPABILITIES,
    dependsOn: ["surfaces", "category"],
    defaultValue: (values) => {
      const ticked = new Set<string>(categoryInfo(one(values, "category")).capabilities);
      if (has(values, "surfaces", "app") || has(values, "surfaces", "admin")) ticked.add("auth");
      if (has(values, "surfaces", "admin")) ticked.add("roles");
      return inCapabilityOrder(ticked);
    },
    check: (value, values) => {
      const signedIn = has(values, "surfaces", "app") || has(values, "surfaces", "admin");
      return signedIn && !(Array.isArray(value) && value.includes("auth"))
        ? "A signed-in app or an admin area needs auth."
        : null;
    },
  },
  {
    id: "auth.methods",
    label: "How do people sign in?",
    group: "auth",
    kind: "multi",
    options: [
      { id: "email-password", label: "Email and password" },
      { id: "magic-link", label: "Email link, no password" },
      { id: "google", label: "Google" },
      { id: "github", label: "GitHub" },
      { id: "passkeys", label: "Passkeys" },
    ],
    dependsOn: ["capabilities"],
    when: (values) => has(values, "capabilities", "auth"),
    defaultValue: () => ["email-password"],
    check: (value) =>
      Array.isArray(value) && value.length > 0 ? null : "Pick at least one way to sign in.",
  },
  {
    id: "auth.loginPath",
    label: "Sign-in page",
    group: "auth",
    kind: "text",
    dependsOn: ["capabilities"],
    when: (values) => has(values, "capabilities", "auth"),
    defaultValue: () => "/login",
    check: pathCheck,
  },
  {
    id: "auth.homePath",
    label: "Where people land after signing in",
    group: "auth",
    kind: "text",
    dependsOn: ["surfaces", "capabilities"],
    when: (values) => has(values, "capabilities", "auth"),
    defaultValue: (values) =>
      has(values, "surfaces", "app") ? "/app" : has(values, "surfaces", "admin") ? "/admin" : "/",
    check: pathCheck,
  },
  {
    id: "roles.list",
    label: "Roles",
    help: "One per line.",
    group: "auth",
    kind: "list",
    dependsOn: ["category", "capabilities"],
    when: (values) => has(values, "capabilities", "roles"),
    defaultValue: (values) => [...categoryInfo(one(values, "category")).roles],
    check: (value) => (Array.isArray(value) && value.length > 0 ? null : "Name at least one role."),
  },
  {
    id: "payments.model",
    label: "How do people pay?",
    group: "payments",
    kind: "single",
    options: [
      { id: "one-time", label: "One-time purchases" },
      { id: "subscriptions", label: "Subscriptions" },
      { id: "marketplace", label: "Buyers pay sellers, you take a fee" },
    ],
    dependsOn: ["category", "capabilities"],
    when: (values) => has(values, "capabilities", "payments"),
    defaultValue: (values) => categoryInfo(one(values, "category")).payments,
  },
  {
    id: "data.store",
    label: "Database",
    group: "data",
    kind: "single",
    options: [
      { id: "sqlite", label: "SQLite", hint: "One file, nothing to run; fine for most apps" },
      { id: "postgres", label: "Postgres", hint: "A server, for many writers at once" },
    ],
    dependsOn: [],
    defaultValue: () => "sqlite",
  },
  {
    id: "data.entities",
    label: "Starter data",
    help: "The things the app keeps, one per line.",
    group: "data",
    kind: "list",
    dependsOn: ["category"],
    defaultValue: (values) => [...categoryInfo(one(values, "category")).entities],
  },
  {
    id: "seo",
    label: "Search engines and link previews",
    group: "seo",
    kind: "single",
    options: [
      { id: "on", label: "On: titles, sitemap, preview images" },
      { id: "off", label: "Off" },
    ],
    dependsOn: ["surfaces"],
    when: (values) => has(values, "surfaces", "public"),
    defaultValue: () => "on",
  },
  {
    id: "i18n.locales",
    label: "Languages",
    help: "Language codes, one per line.",
    group: "app",
    kind: "list",
    dependsOn: ["capabilities"],
    when: (values) => has(values, "capabilities", "i18n"),
    defaultValue: () => ["en"],
  },
  {
    id: "look.theme",
    label: "Theme",
    group: "look",
    kind: "single",
    options: [
      { id: "system", label: "Follow the device" },
      { id: "light", label: "Light" },
      { id: "dark", label: "Dark" },
    ],
    dependsOn: [],
    defaultValue: () => "system",
  },
  {
    id: "look.accent",
    label: "Accent colour",
    group: "look",
    kind: "single",
    options: [
      { id: "zinc", label: "Ink" },
      { id: "blue", label: "Blue" },
      { id: "orange", label: "Orange" },
      { id: "green", label: "Green" },
      { id: "violet", label: "Violet" },
    ],
    dependsOn: [],
    defaultValue: () => "zinc",
  },
  {
    id: "look.ui",
    label: "Components",
    group: "look",
    kind: "single",
    options: [
      { id: "components", label: "Tailwind with ready-made components" },
      { id: "plain", label: "Plain CSS" },
    ],
    dependsOn: [],
    defaultValue: () => "components",
  },
  {
    id: "deploy",
    label: "Deploy",
    group: "deploy",
    kind: "single",
    options: [
      {
        id: "docker-ci",
        label: "Docker and CI",
        hint: "A Dockerfile, a health check, a CI workflow",
      },
      { id: "none", label: "Not now" },
    ],
    dependsOn: [],
    defaultValue: () => "docker-ci",
  },
];

export const QUESTION_GROUPS: readonly { id: QuestionGroup; label: string }[] = [
  { id: "app", label: "The app" },
  { id: "auth", label: "Accounts" },
  { id: "payments", label: "Payments" },
  { id: "data", label: "Data" },
  { id: "seo", label: "Search engines" },
  { id: "look", label: "Look and feel" },
  { id: "deploy", label: "Deploy" },
];

export function questionById(id: string): Question | null {
  return QUESTIONS.find((q) => Object.is(q.id, id)) ?? null;
}

const TEXT_MAX = 200;
const LIST_MAX = 30;

function toPascal(text: string): string {
  return text
    .split(/[\s_-]+/)
    .filter((part) => part !== "")
    .map((part) => (part[0] as string).toUpperCase() + part.slice(1))
    .join("");
}

/** A posted or pre-filled answer in its question's shape, or null when it does not fit. */
export function normalizeAnswer(id: string, value: unknown): AnswerValue | null {
  const question = questionById(id);
  if (question === null) return null;
  const optionIds = question.options?.map((o) => o.id) ?? [];
  if (question.kind === "single") {
    return typeof value === "string" && optionIds.includes(value) ? value : null;
  }
  if (question.kind === "text") {
    if (typeof value !== "string") return null;
    const text = value.trim();
    return text.length > TEXT_MAX ? null : text;
  }
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return null;
  const items = (value as string[]).map((item) => item.trim()).filter((item) => item !== "");
  if (question.kind === "multi") {
    if (items.some((item) => !optionIds.includes(item))) return null;
    return optionIds.filter((option) => items.includes(option));
  }
  if (items.length > LIST_MAX || items.some((item) => item.length > 60)) return null;
  if (Object.is(id, "data.entities")) {
    if (items.some((item) => !/^[A-Za-z][A-Za-z0-9 _-]*$/.test(item))) return null;
    return [...new Set(items.map(toPascal))];
  }
  return [...new Set(items)];
}

export interface Resolved {
  /** The answer to every visible question: the user's, else Claude's pre-fill, else the default. */
  values: Answers;
  source: Record<string, AnswerSource>;
}

/**
 * Every visible question's answer, in graph order, so a default reads the answers above it.
 * An answer to a hidden question is kept by the caller but has no effect here.
 */
export function resolveAnswers(explicit: Answers, prefill: Answers = {}): Resolved {
  const values: Answers = {};
  const source: Record<string, AnswerSource> = {};
  for (const question of QUESTIONS) {
    if (question.when !== undefined && !question.when(values)) continue;
    const mine =
      question.id in explicit ? normalizeAnswer(question.id, explicit[question.id]) : null;
    const claude =
      question.id in prefill ? normalizeAnswer(question.id, prefill[question.id]) : null;
    if (mine !== null) {
      values[question.id] = mine;
      source[question.id] = "you";
    } else if (claude !== null) {
      values[question.id] = claude;
      source[question.id] = "claude";
    } else {
      values[question.id] = question.defaultValue(values);
      source[question.id] = "default";
    }
  }
  return { values, source };
}

export function visibleQuestions(values: Answers): Question[] {
  return QUESTIONS.filter((q) => q.when === undefined || q.when(values));
}

export interface AnswerIssue {
  question: string;
  message: string;
}

/** What still has to be settled before the plan can be built; empty when every default holds. */
export function answerIssues(values: Answers): AnswerIssue[] {
  const issues: AnswerIssue[] = [];
  for (const question of visibleQuestions(values)) {
    const value = values[question.id];
    if (value === undefined || question.check === undefined) continue;
    const message = question.check(value, values);
    if (message !== null) issues.push({ question: question.id, message });
  }
  return issues;
}

// ---------------------------------------------------------------------------
// A blueprint from the answers alone, for the forms path and when Claude is not there
// ---------------------------------------------------------------------------

function plural(name: string): string {
  if (/[^aeiou]y$/i.test(name)) return `${name.slice(0, -1)}ies`;
  if (/(s|x|ch|sh)$/i.test(name)) return `${name}es`;
  return `${name}s`;
}

function kebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

export function blueprintFromAnswers(values: Answers): Blueprint {
  const surfaces = list(values, "surfaces") as Surface[];
  const entities: PlanEntity[] = list(values, "data.entities").map((name) => ({
    name,
    fields: [],
    relations: [],
  }));
  const routes: PlanRoute[] = [];
  const first = entities[0]?.name ?? null;
  const add = (route: PlanRoute): void => {
    if (!routes.some((r) => Object.is(r.path, route.path))) routes.push(route);
  };
  if (surfaces.includes("public")) {
    add({ path: "/", kind: "page", surface: "public", purpose: "Home" });
    if (first !== null) {
      const base = `/${kebab(plural(first))}`;
      add({ path: base, kind: "page", surface: "public", purpose: `Browse ${plural(first)}` });
      add({ path: `${base}/[id]`, kind: "page", surface: "public", purpose: `One ${first}` });
    }
  }
  if (has(values, "capabilities", "auth")) {
    const surface = surfaces.find((s) => s !== "api") ?? "public";
    if (surfaces.includes(surface)) {
      add({
        path: one(values, "auth.loginPath") || "/login",
        kind: "page",
        surface,
        purpose: "Sign in",
      });
    }
  }
  if (surfaces.includes("app")) {
    const home = one(values, "auth.homePath");
    add({
      path: home === "" || home === "/" ? "/app" : home,
      kind: "page",
      surface: "app",
      purpose: "Your dashboard",
    });
  }
  if (surfaces.includes("admin")) {
    add({ path: "/admin", kind: "page", surface: "admin", purpose: "Admin dashboard" });
  }
  if (surfaces.includes("api")) {
    add({ path: "/api/health", kind: "api", surface: "api", purpose: "Health check" });
    if (first !== null) {
      add({
        path: `/api/${kebab(plural(first))}`,
        kind: "api",
        surface: "api",
        purpose: `${plural(first)} as JSON`,
      });
    }
  }
  return { entities, routes, flows: [] };
}
