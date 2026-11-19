// The ledger's ablations: one Fast stage taken out per scratch build, so the stage's cost is
// the CPU per request it saves. Nothing here touches the repository's sources or the bench
// apps: each variant is a copy (scratch.ts) with these edits and config applied.
//
// Two kinds. A config ablation turns a stage off with Fast's own switch, written into the
// copy's fast.config.ts: what an app opting out would save. A code ablation removes or
// short-circuits the stage in the copy's sources; a few are prototypes of what a compiled
// pipeline would run instead, and say so.

export type AppKind = "bare" | "batteries";

export interface SourceEdit {
  /** Relative to the repository root. */
  file: string;
  /** Must occur exactly once in the file. */
  find: string;
  replace: string;
}

export interface Ablation {
  id: string;
  stage: string;
  /** What is removed, for the ledger's notes. */
  removes: string;
  apps: readonly AppKind[];
  /** Config merged into the copy's fast.config.ts default export. */
  config?: Record<string, unknown>;
  edits?: readonly SourceEdit[];
  /**
   * A git ref whose `packages/` replaces the copy's before the edits: the same app built on
   * an earlier Fast, measured next to this one (`ledger.ts --before`).
   */
  ref?: string;
}

const INDEX = "packages/cli/src/index.ts";
const DISPATCH = "packages/core/src/middleware/dispatch.ts";
const RUN_CHAIN = "packages/core/src/middleware/run.ts";
const REQUEST_BODY = "packages/cli/src/request-body.ts";

const NO_REQUEST_SCOPE: SourceEdit[] = [
  {
    file: INDEX,
    find: `      if (serverStorage.getStore() !== undefined) return fn();
      return serverStorage.run(lazyRequestContext(req), fn);`,
    replace: `      return fn();`,
  },
  {
    file: INDEX,
    find: `          return serverStorage.run(scope, () => render(url, scope));`,
    replace: `          return render(url, scope);`,
  },
];

const NO_RESPONSE_SCOPE: SourceEdit[] = [
  {
    file: INDEX,
    find: `        const result = _runInResponseScope({ cookies, inline: collected }, () =>
          answer(req, ...rest),
        );`,
    replace: `        const result = answer(req, ...rest);`,
  },
  {
    file: INDEX,
    find: `        const result = _runInResponseScope({ cookies, inline: collected }, () =>
          answer(req, server),
        );`,
    replace: `        const result = answer(req, server);`,
  },
];

// A prototype of a compiled pattern route: params from Bun's own match by position (its keys
// are :p<index>, dispatch-plan.ts), no URL parse, no framework-path check, no second match.
// GET and HEAD only; a body still takes the original path.
const PATTERN_FROM_BUN: SourceEdit[] = [
  {
    file: INDEX,
    find: `        return (req, server) => {
          const direct = handlers.get(req.method);`,
    replace: `        const ledgerNames = entry.path
          .split("/")
          .filter(Boolean)
          .flatMap((segment, index) =>
            segment.startsWith(":") ? [[segment.slice(1), \`p\${index}\`] as const] : [],
          );
        return (req, server) => {
          const ledgerDirect = handlers.get(req.method);
          if (
            ledgerDirect !== undefined &&
            routes === pages &&
            (Object.is(req.method, "GET") || Object.is(req.method, "HEAD"))
          ) {
            const bunParams = (req as unknown as { params: Record<string, string> }).params;
            const params: Record<string, string> = {};
            for (const [name, key] of ledgerNames) params[name] = bunParams[key] as string;
            const ledgerHandler = ledgerDirect[2];
            const run = (): Response | Promise<Response> => {
              try {
                return settleApi(
                  req,
                  inRequestScope(req, () => ledgerHandler(lazyContext(req, params, undefined))),
                  ledgerHandler,
                );
              } catch (e) {
                return apiFailure(req, e, ledgerHandler);
              }
            };
            return middlewareEntries.length === 0 ? run() : withMiddleware(req, run);
          }
          const direct = handlers.get(req.method);`,
  },
];

const SSR_RENDER_ONCE: SourceEdit[] = [
  {
    file: INDEX,
    find: `            const content = _renderPageInScope(`,
    replace: `            const ledgerStore = globalThis as unknown as { __ledgerSsr?: ReturnType<typeof _renderPageInScope> };
            const content = ledgerStore.__ledgerSsr ??= _renderPageInScope(`,
  },
];

const LAZY_MIDDLEWARE_CONTEXT: SourceEdit[] = [
  {
    file: DISPATCH,
    find: `import { createRequestContext } from "../rpc/context";`,
    replace: `import { lazyRequestContext as createRequestContext } from "../rpc/context";`,
  },
];

const NO_SPAN: SourceEdit[] = [
  {
    file: RUN_CHAIN,
    find: `    return span(entry.filePath, "middleware", () => entry.middleware(ctx, next)).then(`,
    replace: `    return Promise.resolve(entry.middleware(ctx, next)).then(`,
  },
];

// A prototype of a compiled chain for a path with one _middleware.ts: the entry called
// straight, with one step that does the redirect check and answers a throw, in place of the
// reserved-path check, the store lookup, runChain's per-layer bookkeeping and its span.
const DIRECT_CHAIN: SourceEdit[] = [
  {
    file: DISPATCH,
    find: `    return serverStorage
      .run(createRequestContext(request), () => {`,
    replace: `    if (chain.length === 1) {
      const only = chain[0] as MiddlewareEntry;
      const context = createRequestContext(request);
      return serverStorage.run(context, () => {
        let answered: Promise<Response>;
        try {
          answered = Promise.resolve(only.middleware(Object.assign(context, { url }), handler));
        } catch (error: unknown) {
          answered = Promise.reject(error);
        }
        return answered.then(
          (response) => settle(response, request),
          () => Response.json({ ok: false, error: "Internal Server Error" }, { status: 500 }),
        );
      });
    }
    return serverStorage
      .run(createRequestContext(request), () => {`,
  },
];

const NO_JSON_GUARD: SourceEdit[] = [
  {
    file: REQUEST_BODY,
    find: `  const read = parseJsonBody(text);`,
    replace: `  let read: ReturnType<typeof parseJsonBody>;
  try {
    read = { ok: true, value: JSON.parse(text) } as ReturnType<typeof parseJsonBody>;
  } catch {
    read = { ok: false, malformed: true } as ReturnType<typeof parseJsonBody>;
  }`,
  },
];

// A prototype for a handler that reads only ctx.body (the echo routes): the JSON body read
// with Bun's own text(), guarded as before, without keeping the bytes for a replay or
// swapping the request's prototype to replay them.
const JSON_BODY_DIRECT: SourceEdit[] = [
  {
    file: REQUEST_BODY,
    find: `  let reading: Promise<Uint8Array<ArrayBuffer>>;`,
    replace: `  if (json) {
    return req.text().then(
      (text) => {
        const direct = parseJsonBody(text);
        if (direct.ok) return { body: direct.value };
        if (direct.malformed) return { body: undefined };
        return {
          refused: validationProblem(400, [{ ...direct.issue, path: ["body", ...direct.issue.path] }]),
        };
      },
      () => ({ body: undefined }),
    );
  }
  let reading: Promise<Uint8Array<ArrayBuffer>>;`,
  },
];

const BOTH: readonly AppKind[] = ["bare", "batteries"];

export const ABLATIONS: readonly Ablation[] = [
  {
    id: "aa",
    stage: "none (A/A)",
    removes: "nothing: an identical copy, so its saving is the method's noise",
    apps: BOTH,
  },
  {
    id: "no-compression",
    stage: "compression wrapper",
    removes: "server.compression false: no encoder wrapper, no Vary",
    apps: BOTH,
    config: { server: { compression: false } },
  },
  {
    id: "no-headers",
    stage: "security headers",
    removes: "security.headers false: no HSTS, nosniff, referrer, COOP, CORP, permissions",
    apps: BOTH,
    config: { security: { headers: false } },
  },
  {
    id: "no-csp",
    stage: "CSP and nonce",
    removes: "security.csp false: no policy header and no per-response nonce",
    apps: BOTH,
    config: { security: { csp: false } },
  },
  {
    id: "no-csrf-limit",
    stage: "CSRF and body limit",
    removes: "security.csrf false and security.bodyLimit false",
    apps: BOTH,
    config: { security: { csrf: false, bodyLimit: false } },
  },
  {
    id: "no-request-scope",
    stage: "request context (ALS)",
    removes: "the handler's AsyncLocalStorage scope and lazy context; a page's scope.run",
    apps: BOTH,
    edits: NO_REQUEST_SCOPE,
  },
  {
    id: "no-response-scope",
    stage: "cookie jar and response scope",
    removes: "the per-response AsyncLocalStorage scope holding the cookie jar and inline sources",
    apps: BOTH,
    edits: NO_RESPONSE_SCOPE,
  },
  {
    id: "pattern-from-bun",
    stage: "route planning",
    removes: "URL parse, framework-path check and Fast's own match on a pattern route (prototype)",
    apps: BOTH,
    edits: PATTERN_FROM_BUN,
  },
  {
    id: "no-json-guard",
    stage: "validation (JSON guard)",
    removes: "PRD-145's depth, size and prototype-key walk over a parsed JSON body",
    apps: BOTH,
    edits: NO_JSON_GUARD,
  },
  {
    id: "json-body-direct",
    stage: "body read",
    removes:
      "keeping a JSON body's bytes for a replay and the request's prototype swap (prototype)",
    apps: BOTH,
    edits: JSON_BODY_DIRECT,
  },
  {
    id: "ssr-render-once",
    stage: "SSR render",
    removes: "the page render: rendered on the first request and reused",
    apps: ["bare"],
    edits: SSR_RENDER_ONCE,
  },
  {
    id: "lazy-mw-context",
    stage: "middleware context",
    removes: "the eager headers record and cookie jar of a middleware's context (made lazy)",
    apps: ["batteries"],
    edits: LAZY_MIDDLEWARE_CONTEXT,
  },
  {
    id: "no-span",
    stage: "tracing span",
    removes: "span() around each middleware layer with tracing off",
    apps: ["batteries"],
    edits: NO_SPAN,
  },
  {
    id: "direct-chain",
    stage: "middleware dispatch",
    removes: "runChain and the dispatch's extra steps for a one-entry chain (prototype)",
    apps: ["batteries"],
    edits: DIRECT_CHAIN,
  },
];

/** Several ablations as one build, their config merged and their edits in order. */
export function groupAblation(
  id: string,
  parts: readonly Ablation[],
  apps: readonly AppKind[],
): Ablation {
  const config: Record<string, Record<string, unknown>> = {};
  for (const part of parts) {
    for (const [key, value] of Object.entries(part.config ?? {})) {
      config[key] = { ...config[key], ...(value as Record<string, unknown>) };
    }
  }
  return {
    id,
    stage: parts.map((part) => part.stage).join(", "),
    removes: parts.map((part) => part.id).join(", "),
    apps,
    config,
    edits: parts.flatMap((part) => part.edits ?? []),
  };
}

/** Every ablation at once, minus the A/A copy: the additivity check. */
export function combinedAblation(app: AppKind): Ablation {
  const parts = ABLATIONS.filter((each) => each.id !== "aa" && each.apps.includes(app));
  return groupAblation("all", parts, [app]);
}

function byIds(ids: readonly string[]): Ablation[] {
  return ids.map((id) => {
    const found = ABLATIONS.find((each) => each.id === id);
    if (found === undefined) throw new Error(`Unknown ablation: ${id}`);
    return found;
  });
}

/**
 * The two halves of `all`, for the go/stop question. `pipeline`: what a compiled route
 * pipeline could drop or replace without changing a default (the scopes, the pattern match,
 * the chain's machinery; the prototypes stand in for their compiled form). `defaults`: what
 * only an off switch removes. Neither holds the SSR render or the lazy middleware context.
 */
export const GROUPS: readonly Ablation[] = [
  groupAblation(
    "pipeline",
    byIds(["no-request-scope", "no-response-scope", "pattern-from-bun", "no-span", "direct-chain"]),
    ["bare", "batteries"],
  ),
  groupAblation(
    "pipeline-body",
    byIds([
      "no-request-scope",
      "no-response-scope",
      "pattern-from-bun",
      "no-span",
      "direct-chain",
      "json-body-direct",
    ]),
    ["bare", "batteries"],
  ),
  groupAblation(
    "defaults",
    byIds(["no-compression", "no-headers", "no-csp", "no-csrf-limit", "no-json-guard"]),
    ["bare", "batteries"],
  ),
];

/** `source` with each edit applied; throws unless each edit's text occurs exactly once. */
export function applyEdits(source: string, edits: readonly SourceEdit[]): string {
  let out = source;
  for (const edit of edits) {
    const first = out.indexOf(edit.find);
    if (first === -1) throw new Error(`${edit.file}: anchor not found: ${edit.find.slice(0, 60)}`);
    if (out.indexOf(edit.find, first + 1) !== -1) {
      throw new Error(`${edit.file}: anchor occurs more than once: ${edit.find.slice(0, 60)}`);
    }
    out = out.slice(0, first) + edit.replace + out.slice(first + edit.find.length);
  }
  return out;
}

/** The copy's fast.config.ts: the bench app's own config with the ablation's merged over it. */
export function configSource(
  base: Record<string, unknown>,
  extra: Record<string, unknown>,
): string {
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(extra)) {
    const current = merged[key];
    merged[key] =
      typeof current === "object" && current !== null && typeof value === "object"
        ? { ...(current as Record<string, unknown>), ...(value as Record<string, unknown>) }
        : value;
  }
  return `// Written by the ledger for a scratch copy; the bench app's own config is untouched.\nexport default ${JSON.stringify(merged)};\n`;
}
