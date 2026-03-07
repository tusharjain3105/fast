import { runCompilerDemo } from "./demos/compiler";
import { runControlFlowDemo } from "./demos/control-flow";
import { runCounterDemo } from "./demos/counter";
import { runDomDemo } from "./demos/dom";
import { runFormPrimitiveDemo } from "./demos/form-primitive";
import { runQueryPrimitiveDemo } from "./demos/query-primitive";
import { runRenderingModesDemo } from "./demos/rendering-modes";
import { runRouterConfigDemo } from "./demos/router-config";
import { runRouterUrlDemo } from "./demos/router-url";
import { runSSRPipelineDemo } from "./demos/ssr-pipeline";
import { runStylePropDemo } from "./demos/style-prop";
import { runSyntheticEventsDemo } from "./demos/synthetic-events";
import { runTodoListDemo } from "./demos/todo-list";
import { runUserProfileDemo } from "./demos/user-profile";

console.log("=== Fast Example ===\n");

const results: Array<{ name: string; passed: boolean }> = [];

function run(name: string, demo: () => void): void {
  try {
    demo();
    results.push({ name, passed: true });
  } catch (err) {
    console.error(`[${name}] ASSERTION FAILED:`, err);
    results.push({ name, passed: false });
  }
}

run("counter", runCounterDemo);
run("user-profile", runUserProfileDemo);
run("todo-list", runTodoListDemo);
run("compiler", runCompilerDemo);
run("dom", runDomDemo);
run("style-prop", runStylePropDemo);
run("control-flow", runControlFlowDemo);
run("router-url", runRouterUrlDemo);
run("router-config", async () => await runRouterConfigDemo());
run("synthetic-events", async () => await runSyntheticEventsDemo());
run("ssr-pipeline", async () => await runSSRPipelineDemo());
run("rendering-modes", async () => await runRenderingModesDemo());
run("query-primitive", async () => await runQueryPrimitiveDemo());
run("form-primitive", runFormPrimitiveDemo);

console.log("\n=== Summary ===");
for (const { name, passed } of results) {
  console.log(`  ${passed ? "PASS" : "FAIL"}  ${name}`);
}

const failed = results.filter((r) => !r.passed).length;
if (failed > 0) {
  console.error(`\n${failed} demo(s) failed.`);
  process.exit(1);
}
console.log("\nAll demos passed.");
