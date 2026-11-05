import { solidStart } from "@solidjs/start/config";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

// SolidStart's defaults: SSR on, streamed, Nitro's node-server preset.
export default defineConfig({
  plugins: [solidStart(), nitro()],
});
