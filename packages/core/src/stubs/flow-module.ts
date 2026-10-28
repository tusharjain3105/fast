// Client-side stand-in for a `*.flow.ts` module (PRD-150).
//
// A flow file holds handlers, effects and data the browser must never see. The client
// build replaces it, as it does a `.server.ts` module, with stand-ins carrying the same
// export names: each flow becomes a handle that reads the run the server rendered, and
// anything else in the file throws on first use.

const IDENTIFIER = "[A-Za-z_$][\\w$]*";
// `const login = flow("login", ...)` and `flow.steps("onboarding", ...)`, exported or not.
const FLOW_DECLARATION = new RegExp(
  `(?:const|let|var)\\s+(${IDENTIFIER})\\s*(?::[^=]+)?=\\s*flow(?:\\.steps)?\\s*\\(\\s*(["'\`])([^"'\`\\\\]+)\\2`,
  "g",
);
const DEFAULT_FLOW = /export\s+default\s+flow(?:\.steps)?\s*\(\s*(["'`])([^"'`\\]+)\1/;
const EXPORT_LIST = /export\s*\{([^}]*)\}/g;

/**
 * Export name to flow name, read from the source without running it. An export whose
 * flow name is not a string literal is missing here and becomes a throwing stand-in.
 */
export function flowExportNames(source: string): Record<string, string> {
  const byVariable: Record<string, string> = {};
  for (const match of source.matchAll(FLOW_DECLARATION)) byVariable[match[1]] = match[3];

  const exported: Record<string, string> = {};
  for (const [variable, flowName] of Object.entries(byVariable)) {
    if (
      new RegExp(`export\\s+(?:const|let|var)\\s+${variable.replace(/\$/g, "\\$")}\\b`).test(source)
    ) {
      exported[variable] = flowName;
    }
  }
  for (const list of source.matchAll(EXPORT_LIST)) {
    for (const part of list[1].split(",")) {
      const [local, alias] = part.trim().split(/\s+as\s+/);
      const flowName = byVariable[local?.trim() ?? ""];
      if (!Object.is(flowName, undefined)) exported[(alias ?? local).trim()] = flowName;
    }
  }
  const defaultFlow = DEFAULT_FLOW.exec(source);
  if (defaultFlow) exported.default = defaultFlow[2];
  return exported;
}

/** A state's screen and the module the flow file imports it from (PRD-150 FR7). */
export interface FlowScreenSource {
  readonly state: string;
  readonly source: string;
  /** The exported name, `default` for a default import. */
  readonly imported: string;
}

/** The client-side source that replaces a flow module. */
export function generateFlowModuleStub(
  moduleName: string,
  exportNames: readonly string[],
  source: string,
  helperSpecifier = "@fast/core/flow/client-handle",
  screens: Readonly<Record<string, readonly FlowScreenSource[]>> = {},
): string {
  const flows = flowExportNames(source);
  const lines = [`import { flowClient, flowServerOnly } from ${JSON.stringify(helperSpecifier)};`];
  // Screens are UI: the browser imports them as the flow file did, and nothing else of it.
  const screenMaps: Record<string, string> = {};
  let next = 0;
  for (const [flowName, list] of Object.entries(screens)) {
    const entries: string[] = [];
    for (const screen of list) {
      const local = `__fastScreen${next++}`;
      lines.push(
        Object.is(screen.imported, "default")
          ? `import ${local} from ${JSON.stringify(screen.source)};`
          : `import { ${screen.imported} as ${local} } from ${JSON.stringify(screen.source)};`,
      );
      entries.push(`${JSON.stringify(screen.state)}: ${local}`);
    }
    screenMaps[flowName] = `{ ${entries.join(", ")} }`;
  }
  for (const name of exportNames) {
    const flowName = Object.hasOwn(flows, name) ? flows[name] : undefined;
    const screensArg =
      flowName !== undefined && Object.hasOwn(screenMaps, flowName)
        ? `, ${screenMaps[flowName]}`
        : "";
    const value = Object.is(flowName, undefined)
      ? `flowServerOnly(${JSON.stringify(moduleName)}, ${JSON.stringify(name)})`
      : `flowClient(${JSON.stringify(flowName)}${screensArg})`;
    lines.push(
      Object.is(name, "default") ? `export default ${value};` : `export const ${name} = ${value};`,
    );
  }
  return `${lines.join("\n")}\n`;
}
