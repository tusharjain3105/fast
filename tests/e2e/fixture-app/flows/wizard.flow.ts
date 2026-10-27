import { flow } from "@fast/core/flow";

// A name the person must type: a Standard Schema, as Zod or Valibot would give.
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

// PRD-150: a visitor's run, rendered on first paint by flow.use() and moved on by the
// page's events through the endpoint.
export const wizard = flow("wizard", {
  from: "page",
  initial: "start",
  view: ({ data }) => ({
    name: typeof data.name === "string" ? data.name : "",
    bumps: typeof data.bumps === "number" ? data.bumps : 0,
  }),
  states: {
    start: {
      on: {
        begin: { input: named, handle: ({ input, to }) => to("details", { name: input.name }) },
      },
    },
    details: {
      on: {
        next: "review",
        bump: {
          handle: ({ data, to }) =>
            to("details", { bumps: (typeof data.bumps === "number" ? data.bumps : 0) + 1 }),
        },
        back: "start",
      },
    },
    review: { on: { back: "details" } },
  },
});
