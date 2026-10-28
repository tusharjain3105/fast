// The `validation` setting at run time (PRD-145 FR3). `"required"` and `"optional"` differ
// only at build time; `false` makes route() and rpc(schema, fn) ignore their schemas, and
// `{ responses: false }` skips response schemas alone. The body guard is not a schema and
// stays on under every setting.

/** `fast.config.ts` `validation`, as the CLI reads it. */
export type ValidationMode = "required" | "optional" | false;

export interface ValidationSetting {
  readonly mode: ValidationMode;
  /** False skips response schemas: the handler's value is sent as returned. */
  readonly responses: boolean;
}

export const DEFAULT_VALIDATION: ValidationSetting = { mode: "required", responses: true };

// On globalThis so the CLI's copy of core and the app's resolve to one setting.
const SETTING = Symbol.for("fast.validation");

type ValidationGlobals = { [SETTING]?: ValidationSetting };

/** Sets what every later request uses: the server calls it once with `validation`. */
export function configureValidation(setting: Partial<ValidationSetting> = {}): void {
  (globalThis as ValidationGlobals)[SETTING] = { ...DEFAULT_VALIDATION, ...setting };
}

/** The setting in force: the configured one, else the default. */
export function validationSetting(): ValidationSetting {
  return (globalThis as ValidationGlobals)[SETTING] ?? DEFAULT_VALIDATION;
}

/** False under `validation: false`: input schemas are not run. */
export function inputSchemasEnabled(): boolean {
  return validationSetting().mode !== false;
}

/** False under `validation: false` or `{ responses: false }`. */
export function responseSchemasEnabled(): boolean {
  const setting = validationSetting();
  return setting.mode !== false && setting.responses;
}
