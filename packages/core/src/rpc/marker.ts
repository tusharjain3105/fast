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

/** Brands a function as reachable from a client. Checked by the registry. */
const RPC = Symbol.for("fast.rpc");

export type RpcFunction<A extends unknown[], R> = ((...args: A) => Promise<R>) & {
  readonly [RPC]: true;
};

/**
 * Marks `fn` as callable from the browser.
 *
 * On the server the returned function calls `fn` directly. SSR, route handlers
 * and other server functions reach it as an ordinary call with no HTTP round
 * trip; the client build is the only place the call becomes a request.
 */
export function rpc<A extends unknown[], R>(fn: (...args: A) => R | Promise<R>): RpcFunction<A, R> {
  const callable = async (...args: A): Promise<R> => fn(...args);
  return Object.defineProperty(callable, RPC, {
    value: true,
    enumerable: false,
  }) as RpcFunction<A, R>;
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

/**
 * The exported names in `source` that are assigned from a framework `rpc()`.
 *
 * Comments are stripped first, so a commented-out server function does not
 * register an endpoint that no longer exists.
 */
export function rpcExportNames(source: string): string[] {
  const stripped = source.replace(BLOCK_COMMENT, "").replace(LINE_COMMENT, "");
  const local = localRpcName(stripped);
  if (local === undefined) return [];

  const escaped = local.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found: string[] = [];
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
      found.push(name);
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
          found.push(exported);
        }
      }
    }
  }

  return found;
}
