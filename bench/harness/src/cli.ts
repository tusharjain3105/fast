// bun run bench [suite...] [--only a,b] [--runtime node|bun]
import { join } from "node:path";

import { runBench } from "./runner";
import { suites } from "./suites";

const benchRoot = join(import.meta.dir, "..", "..");

const code = await runBench({
  argv: Bun.argv.slice(2),
  suites,
  resultsDir: join(benchRoot, "results"),
  log: (line) => console.log(line),
  cwd: benchRoot,
});
process.exit(code);
