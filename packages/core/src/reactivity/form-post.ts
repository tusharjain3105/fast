// PRD-49: what a form() with an action shares with the server half of a no-JS post.
//
// Client safe on purpose: form() and <Form> ship to the browser, so the server's part
// (the CSRF token, the posted values a re-render shows) arrives through hooks the server
// module installs, the way the request-key probe does in request-scope.ts.

/** The hidden input naming the server function a no-JS post calls. */
export const FORM_ACTION_FIELD = "_fast_action";

/** What a no-JS post left for the re-render of its page: values, errors, submitError. */
export interface PostedForm {
  /** Decoded values by field name (`handle`, `address.city`, `tags.0.label`). */
  readonly values: ReadonlyMap<string, unknown>;
  /** Field errors by field name. A field with none is valid. */
  readonly errors: Readonly<Record<string, string>>;
  /** The action's failure, shown as `submitError`, or null. */
  readonly submitError: Error | null;
}

/** A leaf field definition as form() takes it. */
export interface FormLeafDefinition {
  readonly value: unknown;
  readonly validate?: (value: never) => string | null;
}

/** What the server needs to decode and validate a post for one action. */
export interface FormDefinition {
  readonly fields: Readonly<Record<string, unknown>>;
  readonly redirect: string | ((result: never) => string) | undefined;
}

interface FormServerHooks {
  /** The visitor's CSRF token, or null outside a request. */
  token(): string | null;
  /** The post being answered for `actionId` in this request, if any. */
  posted(actionId: string): PostedForm | undefined;
  /** This request's page URL, path and query. */
  pageUrl(): string | null;
  /** The route pattern of the page being rendered, such as `/signup`. */
  pagePattern(): string | null;
}

const NO_HOOKS: FormServerHooks = {
  token: () => null,
  posted: () => undefined,
  pageUrl: () => null,
  pagePattern: () => null,
};

// On globalThis, as the JSON limits are: the CLI's copy of core and the app's may be two
// module instances, and both must see one set of hooks and definitions.
const HOOKS = Symbol.for("fast.form.hooks");
const DEFINITIONS = Symbol.for("fast.form.definitions");

type FormGlobals = {
  [HOOKS]?: FormServerHooks;
  [DEFINITIONS]?: Map<string, FormDefinition>;
};

const globals = globalThis as FormGlobals;

/** Installed by server/form-post.ts, which the server imports. */
export function _setFormServerHooks(next: FormServerHooks | null): void {
  globals[HOOKS] = next ?? NO_HOOKS;
}

export function _formServerHooks(): FormServerHooks {
  return globals[HOOKS] ?? NO_HOOKS;
}

// Keyed by the page and the action, registered as <Form> renders on the server: the post
// is decoded by the form that page showed. Newest wins: `fast dev` re-imports a page per
// request, and a form made in a component is made again on every render.
globals[DEFINITIONS] ??= new Map<string, FormDefinition>();
const definitions = globals[DEFINITIONS];

function definitionKey(pagePattern: string, actionId: string): string {
  return `${pagePattern}#${actionId}`;
}

export function _registerFormDefinition(
  pagePattern: string,
  actionId: string,
  definition: FormDefinition,
): void {
  definitions.set(definitionKey(pagePattern, actionId), definition);
}

export function _formDefinition(pagePattern: string, actionId: string): FormDefinition | undefined {
  return definitions.get(definitionKey(pagePattern, actionId));
}

export function _clearFormDefinitions(): void {
  definitions.clear();
}

/** The `name` a bound control renders for a form field, on a form with an action. */
export const FIELD_NAME: unique symbol = Symbol.for("fast.formFieldName");

/** The field's name for a form post, or null when it has none. */
export function fieldNameOf(box: unknown): string | null {
  if (box === null || typeof box !== "object") return null;
  const name = (box as { [FIELD_NAME]?: unknown })[FIELD_NAME];
  return typeof name === "string" ? name : null;
}

/** What <Form> reads off a form() result. */
export interface FormMeta extends FormDefinition {
  readonly action: ((values: never) => Promise<unknown>) | undefined;
  /** Writes `value` to the field posted as `name`, as a clicked submit button posts it. */
  setField(name: string, value: string): void;
}

export const FORM_META: unique symbol = Symbol.for("fast.formMeta");

export function formMetaOf(value: unknown): FormMeta | undefined {
  if (value === null || typeof value !== "object") return undefined;
  return (value as { [FORM_META]?: FormMeta })[FORM_META];
}
