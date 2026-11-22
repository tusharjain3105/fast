// PRD-88 review: `fast types` writes the generated declarations tsc reads (.fast/routes.d.ts,
// .fast/types for ./$types, .fast/icons.d.ts) without starting a server or building, so a
// fresh checkout or a CI job type-checks before anything else ran.

import { createRouteIndex } from "../../core/src/router/scanner";
import { readIconConfig } from "./icon-config";
import { writeIconTypes } from "./icon-types";
import { writeRouteMap } from "./route-map";
import { resolveRoutesDir } from "./routes-dir";
import { typedObjectEnabled } from "./routes-object-delivery";

/** Writes the app's generated types; returns how many route files they cover. Throws on a broken route. */
export function writeAppTypes(
  projectPath: string,
  fastConfig: Record<string, unknown> | undefined,
): number {
  const { dir, name } = resolveRoutesDir(projectPath, fastConfig?.routesDir);
  const index = createRouteIndex(dir, name);
  // The same errors fast dev stops on: a conflict or a refused path override.
  index.entries();
  const files = index.files();
  writeRouteMap(projectPath, files, { typedObject: typedObjectEnabled(fastConfig) });
  writeIconTypes(projectPath, { sets: readIconConfig(fastConfig).sets });
  return files.length;
}
