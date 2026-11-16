// Preloaded (`bun --preload`) by a patched worker before anything of Fast loads: registers the
// overlay that serves the patch release for the installed package. See overlay.ts.
import { plugin } from "bun";

import { createOverlayPlugin, OVERLAY_ENV, overlayFromEnv } from "./overlay";

const mappings = overlayFromEnv(process.env[OVERLAY_ENV]);
// Not passed on to anything this worker starts.
delete process.env[OVERLAY_ENV];
if (mappings.length > 0) {
  try {
    plugin(createOverlayPlugin(mappings));
  } catch (error) {
    // A patch file missing or changed since the supervisor checked it: never run it.
    console.error(`[autopatch] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(70);
  }
}
