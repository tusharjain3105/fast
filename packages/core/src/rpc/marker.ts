// What makes a function callable from the browser (PRD-47).
//
// Two layers decide the boundary, and both have to pass. The `.server.ts`
// convention decides what ships: that module is replaced in the client build,
// so its source and its secrets never reach a browser. This file is the second
// layer, deciding what is callable once it has not shipped.
//
// Only a wrapped function is registered, so only a wrapped function has an id
// that an incoming request can name. Forgetting the wrapper therefore fails
// closed: the function is simply not reachable. The failure worth designing
// against is the opposite one, where a helper becomes a public endpoint because
// it happened to sit in the same file as a server function.

import {
  checkStandard,
  type StandardInput,
  type StandardOutput,
  type StandardSchemaV1,
} from "../socket/standard-schema";
import { _noteRenderRead } from "../ssr/read-probe";
import { validationError } from "../validation/error";
import { inputSchemasEnabled, responseSchemasEnabled } from "../validation/mode";
import { checkResponse } from "../validation/response";

/** Brands a function as reachable from a client. Checked by the registry. */
const RPC = Symbol.for("fast.rpc");
// The schemas and the unchecked function, so the endpoint can answer a failed check
// itself rather than tell it apart from a check failing deeper in the call.
const RPC_SCHEMA = Symbol.for("fast.rpc.schema");
const RPC_RESPONSE = Symbol.for("fast.rpc.response");
const RPC_TARGET = Symbol.for("fast.rpc.target");

export type RpcFunction<A extends unknown[], R> = ((...args: A) => Promise<R>) & {
  readonly [RPC]: true;
};

/** `rpc()`'s last argument. */
export interface RpcOptions<Response extends StandardSchemaV1 = StandardSchemaV1> {
  /**
   * What the function returns is sent as this schema's output: fields it does not
   * declare are removed, on server calls as well as browser ones.
   */
  readonly response: Response;
}

/** A tuple type as a mutable parameter list: schemas often declare readonly tuples. */
type ArgsOf<T> = T extends readonly unknown[] ? [...T] : never;

type AnyFunction = (...args: unknown[]) => unknown;

/**
 * Marks `fn` as callable from the browser.
 *
 * On the server the returned function calls `fn` directly. SSR, route handlers
 * and other server functions reach it as an ordinary call with no HTTP round
 * trip; the client build is the only place the call becomes a request.
 *
 * With a schema first (a Standard Schema tuple, such as `z.tuple([z.uuid()])`), the
 * arguments are checked before `fn` runs, on every call: a failed check answers a
 * browser 422 and rejects there with a `ValidationError`. With `{ response }` last,
 * the return value is sent as that schema's output, undeclared fields removed.
 */
export function rpc<A extends unknown[], R>(fn: (...args: A) => R | Promise<R>): RpcFunction<A, R>;
export function rpc<S extends StandardSchemaV1, R>(
  schema: S,
  fn: (...args: ArgsOf<StandardOutput<S>>) => R | Promise<R>,
): RpcFunction<ArgsOf<StandardInput<S>>, R>;
export function rpc<A extends unknown[], Response extends StandardSchemaV1>(
  fn: (...args: A) => StandardInput<Response> | Promise<StandardInput<Response>>,
  options: RpcOptions<Response>,
): RpcFunction<A, StandardOutput<Response>>;
export function rpc<S extends StandardSchemaV1, Response extends StandardSchemaV1>(
  schema: S,
  fn: (
    ...args: ArgsOf<StandardOutput<S>>
  ) => StandardInput<Response> | Promise<StandardInput<Response>>,
  options: RpcOptions<Response>,
): RpcFunction<ArgsOf<StandardInput<S>>, StandardOutput<Response>>;
export function rpc(
  first: StandardSchemaV1 | AnyFunction,
  second?: AnyFunction | RpcOptions,
  third?: RpcOptions,
): RpcFunction<unknown[], unknown> {
  // By the arguments' places, not typeof first: an ArkType schema is itself a function.
  // The function is the last function argument; a schema comes before it.
  const withSchema = typeof second === "function";
  const schema = withSchema ? (first as StandardSchemaV1) : undefined;
  const fn = (withSchema ? second : first) as AnyFunction;
  const response = (withSchema ? third : (second as RpcOptions | undefined))?.response;

  if (schema === undefined && response === undefined) {
    const callable = async (...args: unknown[]): Promise<unknown> => {
      _noteRenderRead("load", "rpc()");
      return fn(...args);
    };
    return Object.defineProperty(callable, RPC, {
      value: true,
      enumerable: false,
    }) as RpcFunction<unknown[], unknown>;
  }

  // A call on the server is checked as a browser call is: fn always gets the arguments'
  // output, and SSR renders only the declared fields.
  const callable = async (...args: unknown[]): Promise<unknown> => {
    _noteRenderRead("load", "rpc()");
    let input = args;
    if (schema !== undefined && inputSchemasEnabled()) {
      const checked = await checkStandard(schema, args);
      if (!checked.ok) throw validationError(checked.issues);
      input = checked.value as unknown[];
    }
    const value = await fn(...input);
    if (response === undefined || !responseSchemasEnabled()) return value;
    return checkResponse(response, value);
  };
  return Object.defineProperties(callable, {
    [RPC]: { value: true, enumerable: false },
    [RPC_SCHEMA]: { value: schema, enumerable: false },
    [RPC_RESPONSE]: { value: response, enumerable: false },
    [RPC_TARGET]: { value: fn, enumerable: false },
  }) as unknown as RpcFunction<unknown[], unknown>;
}

/** The schemas and unchecked function of an rpc() with an argument or response schema. */
export function rpcSchemaOf(value: unknown):
  | {
      args?: StandardSchemaV1;
      response?: StandardSchemaV1;
      fn: AnyFunction;
    }
  | undefined {
  if (typeof value !== "function") return undefined;
  const record = value as unknown as Record<symbol, unknown>;
  const fn = record[RPC_TARGET] as AnyFunction | undefined;
  if (fn === undefined) return undefined;
  return {
    args: record[RPC_SCHEMA] as StandardSchemaV1 | undefined,
    response: record[RPC_RESPONSE] as StandardSchemaV1 | undefined,
    fn,
  };
}

/** True when `value` came from `rpc()`. */
export function isRpc(value: unknown): boolean {
  return typeof value === "function" && (value as unknown as Record<symbol, unknown>)[RPC] === true;
}

/**
 * The id the wire carries for one export of one module.
 *
 * A hash of the two inputs rather than the readable string, because the
 * readable string is a map of the filesystem and travels to the browser. Both
 * sides derive it from the same inputs, so nothing has to be shipped alongside
 * the bundle to keep them in agreement.
 */
export function rpcId(modulePath: string, exportName: string): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(`${modulePath}#${exportName}`);
  // 128 bits, hex. Long enough that ids cannot be guessed or collided in
  // practice, short enough to read in a log line.
  return hasher.digest("hex").slice(0, 32);
}

// ---------------------------------------------------------------------------
// Finding the wrapped exports in a source file
//
// The client build has to know which exports become callers and which keep
// their throwing stand-in, and it knows that before the module has ever run.
// So this is a syntactic question answered against the source.
//
// Deliberately narrow. It only recognises `rpc` when it was imported from the
// framework, under whatever local name, because a project's own function called
// `rpc` must not be able to open a hole in this one.
// ---------------------------------------------------------------------------

const LINE_COMMENT = /\/\/[^\n]*/g;
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;

const FRAMEWORK_SPECIFIER = /^@fast\/core(\/server)?$/;

/**
 * The local expression `rpc` was imported as, or undefined if it was not.
 *
 * Covers `{ rpc }`, `{ rpc as anything }` and `* as ns` (which yields
 * `ns.rpc`). A namespace import is ordinary, valid code, and missing it would
 * fail closed: the export would silently keep its throwing stand-in, which is
 * safe but gives the developer nothing to work from.
 */
function localRpcName(source: string): string | undefined {
  const named = /import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g;
  for (const match of source.matchAll(named)) {
    if (!FRAMEWORK_SPECIFIER.test(match[2] ?? "")) continue;
    for (const clause of (match[1] ?? "").split(",")) {
      const parts = clause.trim().split(/\s+as\s+/);
      if (parts[0]?.trim() === "rpc") return (parts[1] ?? parts[0])?.trim();
    }
  }

  const namespace = /import\s*\*\s*as\s+([A-Za-z_$][\w$]*)\s*from\s*["']([^"']+)["']/g;
  for (const match of source.matchAll(namespace)) {
    if (FRAMEWORK_SPECIFIER.test(match[2] ?? "")) return `${match[1]}.rpc`;
  }

  return undefined;
}

/** One export assigned from `rpc()`: the module's own name for it and the exported name. */
export interface RpcExportBinding {
  readonly local: string;
  readonly exported: string;
}

/**
 * The exported names in `source` that are assigned from a framework `rpc()`.
 *
 * Comments are stripped first, so a commented-out server function does not
 * register an endpoint that no longer exists.
 */
export function rpcExportNames(source: string): string[] {
  return rpcExportBindings(source).map((binding) => binding.exported);
}

/** rpcExportNames, with the local name each export is declared under. */
export function rpcExportBindings(source: string): RpcExportBinding[] {
  const stripped = source.replace(BLOCK_COMMENT, "").replace(LINE_COMMENT, "");
  const local = localRpcName(stripped);
  if (local === undefined) return [];

  const escaped = local.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found: RpcExportBinding[] = [];
  const seen = new Set<string>();

  // export const listRiffs = rpc(...)
  const direct = new RegExp(
    `export\\s+(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*${escaped}\\s*\\(`,
    "g",
  );
  for (const match of stripped.matchAll(direct)) {
    const name = match[1];
    if (name !== undefined && !seen.has(name)) {
      seen.add(name);
      found.push({ local: name, exported: name });
    }
  }

  // const listRiffs = rpc(...)  ...later...  export { listRiffs }
  const declared = new Set<string>();
  const local2 = new RegExp(
    `(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*${escaped}\\s*\\(`,
    "g",
  );
  for (const match of stripped.matchAll(local2)) {
    if (match[1] !== undefined) declared.add(match[1]);
  }
  for (const match of stripped.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const clause of (match[1] ?? "").split(",")) {
      const parts = clause.trim().split(/\s+as\s+/);
      const source_ = parts[0]?.trim();
      const exported = (parts[1] ?? parts[0])?.trim();
      if (source_ !== undefined && exported !== undefined && declared.has(source_)) {
        if (!seen.has(exported)) {
          seen.add(exported);
          found.push({ local: source_, exported });
        }
      }
    }
  }

  return found;
}

/**
 * What the server build appends to a `.server` module (PRD-49): each `rpc()` export
 * stamped with its wire id, so a form can name the function it was given whichever copy
 * of the module that function came from. Empty when the module has no rpc() export.
 */
export function rpcIdStamps(moduleName: string, source: string): string {
  const lines = rpcExportBindings(source)
    .filter((binding) => binding.exported !== "default")
    .map(
      ({ local, exported }) =>
        `if (typeof ${local} === "function") Object.defineProperty(${local}, ` +
        `Symbol.for("fast.rpc.id"), { value: ${JSON.stringify(rpcId(moduleName, exported))}, configurable: true });`,
    );
  return lines.length === 0 ? "" : `\n${lines.join("\n")}\n`;
}
