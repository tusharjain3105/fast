import { generateFlowModuleStub } from "../../core/src/stubs/flow-module";
import { serverModuleExportNames } from "./server-modules";

/**
 * `*.flow.ts` handling for client builds (PRD-150). A flow file is server code: its
 * handlers, effects and data stay on the server. The client build replaces it with a
 * handle per flow export, which reads the run the server rendered.
 */

// As for `.server`: the marker is the last segment before the optional extension.
const FLOW_MODULE = /(^|[/\\])[^/\\]+\.flow(\.(tsx|ts|jsx|js))?$/;

export function isFlowModuleSpecifier(specifier: string): boolean {
  return FLOW_MODULE.test(specifier);
}

/** The client-side source that replaces a flow module. */
export function buildFlowModuleStub(
  moduleName: string,
  source: string,
  helperSpecifier?: string,
): string {
  return generateFlowModuleStub(
    moduleName,
    serverModuleExportNames(source),
    source,
    helperSpecifier,
  );
}
