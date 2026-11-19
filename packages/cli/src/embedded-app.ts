// PRD-152: what a `fast build --compile` binary carries of the app besides its routes. A binary
// cannot import the app's own files from disk (their `@fast/*` imports resolve to nothing outside
// it), so the build bundles fast.config.ts, the flow files and db/index.ts into the binary, and
// the start path takes them from here. One bundle also means one instance of the app's database
// module, shared by the routes and the flow store.

export interface EmbeddedApp {
  /** fast.config.ts's default export, when the app has one. */
  config?: unknown;
  /** Flow files by their path inside the app, e.g. "flows/order.flow.ts". Already evaluated. */
  flows: Record<string, unknown>;
  /** db/index.ts, when the app has one: its default export or `db`. */
  db?: Record<string, unknown>;
  /** The app's `.server` modules by their rpc module name, for registering `rpc()` exports. */
  serverModules: Record<string, Record<string, unknown>>;
}

const KEY = "__FAST_EMBEDDED_APP__";

// Set by the boot module of `fast build`'s server bundle (.fast/dist/server/index.js).
const SERVER_BUNDLE_KEY = "__FAST_SERVER_BUNDLE__";

/** The source line a server bundle's boot module runs before the CLI loads. */
export function serverBundleMarkSource(): string {
  return `(globalThis as any).${SERVER_BUNDLE_KEY} = true;\n`;
}

/** Whether this process is a built server, the binary or the bundle, not `fast start`. */
export function isBuiltServer(): boolean {
  return (
    embeddedApp() !== null || (globalThis as Record<string, unknown>)[SERVER_BUNDLE_KEY] === true
  );
}

export function embeddedApp(): EmbeddedApp | null {
  return ((globalThis as Record<string, unknown>)[KEY] as EmbeddedApp | undefined) ?? null;
}

/** The binary entry's source lines that import the app's files and register them. */
export function embeddedAppSource(input: {
  configFile: string | null;
  flowFiles: { path: string; file: string }[];
  dbFile: string | null;
  serverModules: { name: string; file: string }[];
}): string {
  const lines: string[] = [];
  const flows: string[] = [];
  const servers: string[] = [];
  if (input.configFile !== null)
    lines.push(`import * as fastConfig from ${JSON.stringify(input.configFile)};`);
  input.flowFiles.forEach((flow, index) => {
    lines.push(`import * as flow${index} from ${JSON.stringify(flow.file)};`);
    flows.push(`${JSON.stringify(flow.path)}: flow${index}`);
  });
  if (input.dbFile !== null) lines.push(`import * as appDb from ${JSON.stringify(input.dbFile)};`);
  input.serverModules.forEach((entry, index) => {
    lines.push(`import * as server${index} from ${JSON.stringify(entry.file)};`);
    servers.push(`${JSON.stringify(entry.name)}: server${index}`);
  });
  lines.push(
    `(globalThis as any).${KEY} = {`,
    input.configFile === null ? "" : "  config: fastConfig.default,",
    `  flows: { ${flows.join(", ")} },`,
    input.dbFile === null ? "" : "  db: appDb,",
    `  serverModules: { ${servers.join(", ")} },`,
    "};",
  );
  return lines.filter((line) => line !== "").join("\n");
}
