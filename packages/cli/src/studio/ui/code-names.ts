// Names and route paths Studio turns into code: the one definition the MCP build tools and the
// onboarding plan validator both use, so a plan Claude or the user writes can always be built.
// Plain TypeScript with no imports: the server and the browser load it alike.

/**
 * Words that cannot be a binding name, in strict mode or a module, plus the ones TypeScript
 * treats as types.
 */
export const RESERVED_WORDS: ReadonlySet<string> = new Set(
  (
    "await break case catch class const continue debugger default delete do else enum export " +
    "extends false finally for function if implements import in instanceof interface let new " +
    "null package private protected public return static super switch this throw true try " +
    "typeof var void while with yield arguments eval undefined NaN Infinity any boolean " +
    "never number object string symbol unknown bigint"
  ).split(" "),
);

/** Globals a generated type or component named the same would shadow. */
export const GLOBAL_NAMES: ReadonlySet<string> = new Set(
  (
    "Object Array Function Class Promise String Number Boolean Symbol BigInt Map Set WeakMap " +
    "WeakSet WeakRef Date Error TypeError RangeError RegExp JSON Math Reflect Proxy Intl " +
    "Response Request Headers URL URLSearchParams FormData Blob File Event Node Element " +
    "Document Window Record Partial Required Readonly Pick Omit Exclude Extract Iterator"
  ).split(" "),
);

/** Keys that reach an object's prototype when used as a property name. */
const PROTOTYPE_KEYS: ReadonlySet<string> = new Set(["constructor", "prototype", "__proto__"]);

/** Fields every entity gets on its own. */
export const AUTOMATIC_FIELDS: ReadonlySet<string> = new Set([
  "id",
  "createdAt",
  "updatedAt",
  "created_at",
  "updated_at",
]);

export function reservedProblem(name: string, what: string): string | null {
  return RESERVED_WORDS.has(name)
    ? `${JSON.stringify(name)} is a reserved word in JavaScript; choose another ${what}.`
    : null;
}

/** What is wrong with an entity's type name, or null. The caller checks its own casing. */
export function entityNameProblem(name: string): string | null {
  if (RESERVED_WORDS.has(name) || RESERVED_WORDS.has(name.toLowerCase())) {
    return `${JSON.stringify(name)} is a reserved word in JavaScript; choose another entity name.`;
  }
  if (GLOBAL_NAMES.has(name)) {
    return `${JSON.stringify(name)} is a built-in JavaScript name; choose another entity name.`;
  }
  return null;
}

/** What is wrong with a field name, or null. The caller checks its own casing. */
export function fieldNameProblem(name: string): string | null {
  if (AUTOMATIC_FIELDS.has(name)) {
    return `${JSON.stringify(name)} is added to every entity for you; leave it out.`;
  }
  if (PROTOTYPE_KEYS.has(name)) {
    return `${JSON.stringify(name)} reaches the object prototype; choose another field name.`;
  }
  return reservedProblem(name, "field name");
}

// ---------------------------------------------------------------------------
// Route paths in [id] syntax. Fast's router skips files and folders starting with "_" (layouts,
// middleware, _ui) and "." never reaches it as a route, so neither starts a segment here.
// ---------------------------------------------------------------------------

export const STATIC_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const PARAM_SEGMENT = /^\[[A-Za-z_][A-Za-z0-9_]*\]$/;
const CATCH_ALL_SEGMENT = /^\[\.\.\.[A-Za-z_][A-Za-z0-9_]*\]$/;
const GROUP_SEGMENT = /^\([A-Za-z0-9-]+\)$/;
/** Folder names that are tooling, not pages, wherever they appear. */
const FORBIDDEN_SEGMENTS: ReadonlySet<string> = new Set(["node_modules", "__proto__"]);

export interface RoutePath {
  segments: string[];
  params: string[];
}

export interface RoutePathOptions {
  /** `(name)` folders, which group files without a URL segment; the build tools allow them. */
  groups?: boolean;
}

/** The path's segments and params, or why it is not a route path Studio can write. */
export function parseRoutePath(path: string, options: RoutePathOptions = {}): RoutePath | string {
  if (!path.startsWith("/")) return 'it must start with "/"';
  if (path.includes("\\")) return "it has a backslash";
  if (Object.is(path, "/")) return { segments: [], params: [] };
  const segments = path.slice(1).split("/");
  const params: string[] = [];
  for (const [index, segment] of segments.entries()) {
    if (segment === "") return 'it has an empty segment ("//" or a trailing "/")';
    if (segment === "." || segment === "..") return '"." and ".." are not allowed';
    if (Object.is(segment, "index")) return '"index" names a file, not a segment';
    if (FORBIDDEN_SEGMENTS.has(segment)) return `${JSON.stringify(segment)} is not a page`;
    if (CATCH_ALL_SEGMENT.test(segment)) {
      if (index !== segments.length - 1) return "a [...name] segment must be last";
      params.push(segment.slice(4, -1));
      continue;
    }
    if (PARAM_SEGMENT.test(segment)) {
      params.push(segment.slice(1, -1));
      continue;
    }
    if (options.groups === true && GROUP_SEGMENT.test(segment)) continue;
    if (STATIC_SEGMENT.test(segment)) continue;
    return `segment ${JSON.stringify(segment)} is not a name, [param] or [...rest]`;
  }
  if (new Set(params).size !== params.length) return "a parameter is named twice";
  for (const param of params) {
    const problem = reservedProblem(param, "parameter name");
    if (problem !== null) return problem;
  }
  return { segments, params };
}

// ---------------------------------------------------------------------------
// PRD-154 step 4: what a build turns a plan's name and roles into. A role is stored by the app
// and is the local part of its dev user's address, so it stays lowercase and plain.
// ---------------------------------------------------------------------------

export const ROLE_NAME = /^[a-z][a-z0-9-]{0,31}$/;
const PACKAGE_NAME = /^[a-z][a-z0-9-]{0,49}$/;
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;

/** A plan's role ("Seller", "support agent") as the app stores it, or null when it cannot be one. */
export function roleName(raw: string): string | null {
  const name = raw
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
  if (!ROLE_NAME.test(name) || RESERVED_WORDS.has(name) || PROTOTYPE_KEYS.has(name)) return null;
  return name;
}

/** The app's display name, or why it cannot be written into config and pages. */
export function appTitleProblem(title: string): string | null {
  const text = title.trim();
  if (text === "") return "The app has no name.";
  if (text.length > 60) return "The app's name is longer than 60 characters.";
  if (CONTROL.test(text)) return "The app's name has a control character.";
  return null;
}

/** The package name for a display name ("Gavel & Relic" is gavel-relic), or null. */
export function packageName(title: string): string | null {
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50)
    .replace(/-+$/, "");
  if (slug === "") return null;
  const name = /^[a-z]/.test(slug) ? slug : `app-${slug}`;
  return PACKAGE_NAME.test(name) && name !== "node-modules" ? name : null;
}
