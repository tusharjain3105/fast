import { flow } from "@fast/core/flow";

// Standard Schemas, as Zod or Valibot would give: an email has an @.
function emailField(value: unknown): value is string {
  return typeof value === "string" && value.includes("@");
}

const strictData = {
  "~standard": {
    version: 1 as const,
    vendor: "fixture",
    validate(value: unknown) {
      const email = (value as { email?: unknown } | null)?.email;
      if (email === undefined || emailField(email)) return { value: { email } };
      return { issues: [{ message: "Invalid email address", path: ["email"] }] };
    },
  },
};

const emailInput = {
  "~standard": {
    version: 1 as const,
    vendor: "fixture",
    validate(value: unknown) {
      const email = (value as { email?: unknown } | null)?.email;
      if (emailField(email)) return { value: { email } };
      return { issues: [{ message: "Enter an email", path: ["email"] }] };
    },
  },
};

// A step that fails the same way every time: its fail() patch breaks the data schema, so
// the endpoint answers a final error and the page's handle sends the event once.
export const strict = flow("strict", {
  data: strictData,
  from: "page",
  initial: "welcome",
  states: {
    welcome: {
      on: {
        submit: {
          input: emailInput,
          handle: ({ fail }) =>
            fail({ email: "User does not exist" }, { email: "User does not exist" }),
        },
      },
    },
  },
});
