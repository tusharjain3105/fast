// bun run bench [suite...] [--only a,b] [--runtime node|bun]
//   server only: [--routes a,b] [--connections 50,200] [--duration seconds] [--no-batteries]
//   [--against elysia] [--quick]: Fast and that rival only, exit 1 on a loss beyond the spread
// FAST_BENCH_RESULTS_DIR redirects saved runs, so tests never write into bench/results/.
import { join } from "node:path";

import { runBench } from "./runner";
import { suites } from "./suites";

const benchRoot = join(import.meta.dir, "..", "..");

const code = await runBench({
  argv: Bun.argv.slice(2),
  suites,
  resultsDir: process.env.FAST_BENCH_RESULTS_DIR ?? join(benchRoot, "results"),
  log: (line) => console.log(line),
  cwd: benchRoot,
});
process.exit(code);
