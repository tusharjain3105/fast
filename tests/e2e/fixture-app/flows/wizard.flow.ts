import { flow } from "@fast/core/flow";

// PRD-150: a visitor's run, rendered on first paint by flow.use().
export const wizard = flow("wizard", {
  from: "page",
  initial: "start",
  view: ({ data }) => ({ name: typeof data.name === "string" ? data.name : "" }),
  states: {
    start: {
      on: {
        begin: {
          handle: ({ input, to }) => to("details", { name: (input as { name: string }).name }),
        },
      },
    },
    details: { on: { back: "start" } },
  },
});
