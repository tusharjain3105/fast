import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import type { NextConfig } from "next";

const config: NextConfig = {
  // The routes import ../shared/page.ts, outside this app.
  turbopack: { root: dirname(dirname(fileURLToPath(import.meta.url))) },
};

export default config;
