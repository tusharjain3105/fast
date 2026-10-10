import { selfSuite } from "../../suites/self/src/index";
import type { Suite } from "./runner";

// Each suite lives in bench/suites/<name>/ and is added here (PRD-79 tasks 2 to 5).
export const suites: Suite[] = [selfSuite];
