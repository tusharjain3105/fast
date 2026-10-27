import { flow } from "@fast/core/flow";

import { ConfirmStep, FinishedStep, NameStep } from "../components/flow-steps";

// PRD-150 task 4 (FR7): each step has its own URL, a screen and, for some, a title.
const named = {
  "~standard": {
    version: 1 as const,
    vendor: "fixture",
    validate(value: unknown) {
      const name = (value as { name?: unknown } | null)?.name;
      if (typeof name === "string" && name.trim().length > 0) return { value: { name: name.trim() } };
      return { issues: [{ message: "Enter a name", path: ["name"] }] };
    },
  },
};

export const steps = flow("steps", {
  from: "page",
  urls: true,
  initial: "name",
  view: ({ data }) => ({ name: typeof data.name === "string" ? data.name : "" }),
  states: {
    name: {
      title: "Your name",
      screen: NameStep,
      on: { next: { input: named, handle: ({ input, to }) => to("confirm", { name: input.name }) } },
    },
    confirm: { screen: ConfirmStep, on: { finish: "finished", back: "name" } },
    finished: { title: "All done", screen: FinishedStep, on: { again: "name" } },
  },
});
