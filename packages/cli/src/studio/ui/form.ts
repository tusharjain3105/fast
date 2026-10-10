// A server function's typed form, as values and arguments (PRD-82 task 3).
// Pure, so it is unit-tested.

export interface Param {
  name: string;
  type: string;
  optional: boolean;
  defaultValue?: string;
}

export type FieldKind = "string" | "number" | "boolean" | "json";

export interface FieldValue {
  raw: string;
  checked: boolean;
  /** Left out of the call, as if the caller passed nothing. */
  missing: boolean;
}

export interface EdgeCase {
  label: string;
  value: Partial<FieldValue>;
}

export function fieldKind(type: string): FieldKind {
  const t = type.trim();
  if (t === "string") return "string";
  if (t === "number") return "number";
  if (t === "boolean") return "boolean";
  return "json";
}

export function emptyValue(param: Param): FieldValue {
  const kind = fieldKind(param.type);
  if (kind === "boolean")
    return { raw: "", checked: param.defaultValue === "true", missing: false };
  if (param.defaultValue !== undefined && kind !== "json") {
    return {
      raw: param.defaultValue.replace(/^["'`]|["'`]$/g, ""),
      checked: false,
      missing: false,
    };
  }
  return { raw: "", checked: false, missing: false };
}

const LONG = "x".repeat(10_000);

export function edgeCases(param: Param): EdgeCase[] {
  const missing: EdgeCase = { label: "missing", value: { missing: true } };
  switch (fieldKind(param.type)) {
    case "string":
      return [
        { label: '""', value: { raw: "", missing: false } },
        { label: "10 000 chars", value: { raw: LONG, missing: false } },
        { label: "<script>", value: { raw: "<script>alert(1)</script>", missing: false } },
        missing,
      ];
    case "number":
      return [
        { label: "0", value: { raw: "0", missing: false } },
        { label: "-1", value: { raw: "-1", missing: false } },
        { label: "1e9", value: { raw: "1e9", missing: false } },
        missing,
      ];
    case "boolean":
      return [missing];
    default:
      return [
        { label: "null", value: { raw: "null", missing: false } },
        { label: "{}", value: { raw: "{}", missing: false } },
        missing,
      ];
  }
}

/** One parameter's value, or undefined when it is left out. Throws on bad input. */
function argumentFor(param: Param, value: FieldValue): unknown {
  if (value.missing) return undefined;
  switch (fieldKind(param.type)) {
    case "string":
      return value.raw;
    case "boolean":
      return value.checked;
    case "number": {
      if (value.raw.trim() === "") {
        if (param.optional) return undefined;
        throw new Error(`${param.name} is a number; enter one, or mark it missing.`);
      }
      const n = Number(value.raw);
      if (Number.isNaN(n)) throw new Error(`${param.name} is a number, and "${value.raw}" is not.`);
      return n;
    }
    default: {
      if (value.raw.trim() === "") return param.optional ? undefined : null;
      try {
        return JSON.parse(value.raw);
      } catch {
        throw new Error(`${param.name} must be JSON, such as {"q": "milk"}.`);
      }
    }
  }
}

/** The arguments array for a call. Trailing left-out parameters are dropped. */
export function argsFromForm(params: readonly Param[], values: readonly FieldValue[]): unknown[] {
  const args = params.map((p, i) => argumentFor(p, values[i] ?? emptyValue(p)));
  while (args.length > 0 && args[args.length - 1] === undefined) args.pop();
  // JSON has no undefined; a gap in the middle is sent as null.
  return args.map((a) => (a === undefined ? null : a));
}

/** The signature as the call bar shows it. */
export function signatureText(params: readonly Param[], returns: string | null): string {
  const list = params
    .map((p) => {
      const rest = p.name.startsWith("...");
      const optional = p.optional && !rest && p.defaultValue === undefined ? "?" : "";
      return `${p.name}${optional}: ${p.type}`;
    })
    .join(", ");
  return `(${list})${returns === null ? "" : ` => ${returns}`}`;
}
