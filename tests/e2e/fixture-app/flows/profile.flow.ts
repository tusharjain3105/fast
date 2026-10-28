import { flow } from "@fast/core/flow";

// PRD-150 (10a): one run per signed-in user. Signed out, the page renders `initial` and
// its first event answers 401.
export const profile = flow("user-profile", {
  per: "user",
  from: "page",
  initial: "intro",
  states: { intro: { on: { start: "editing" } }, editing: {} },
});
