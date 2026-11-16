// Preloaded (`bun --preload`) by a patched worker before anything of Fast loads: registers the
// overlay that serves the patch release for the installed package. See overlay.ts.
import { plugin } from "bun";

import { createOverlayPlugin, OVERLAY_ENV, overlayFromEnv } from "./overlay";

const mappings = overlayFromEnv(process.env[OVERLAY_ENV]);
if (mappings.length > 0) plugin(createOverlayPlugin(mappings));
