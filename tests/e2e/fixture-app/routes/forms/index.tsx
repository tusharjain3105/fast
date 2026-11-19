import { Form, form, Show } from "@fast/core";

import { createAccount } from "../../server/signup.server";

// PRD-49: one form that works with JavaScript off (a native post) and on (RPC).
const signup = form({
  fields: {
    handle: {
      value: "",
      validate: (v: string) => (v.length < 3 ? "At least 3 characters." : null),
    },
    email: {
      value: "",
      validate: (v: string) => (v.includes("@") ? null : "That is not an email address."),
    },
  },
  action: createAccount,
  redirect: "/forms/welcome",
});

export default function SignupPage() {
  return (
    <main>
      <h1>Sign up</h1>
      <Form of={signup} data-testid="signup">
        <input data-testid="handle" bind:value={signup.handle} />
        <Show when={signup.handle.error !== null}>
          <p data-testid="handle-error">{signup.handle.error}</p>
        </Show>
        <input data-testid="email" bind:value={signup.email} />
        <Show when={signup.email.error !== null}>
          <p data-testid="email-error">{signup.email.error}</p>
        </Show>
        <Show when={signup.submitError !== null}>
          <p data-testid="submit-error">
            {signup.submitError instanceof Error ? signup.submitError.message : ""}
          </p>
        </Show>
        <button data-testid="create">Create account</button>
      </Form>
    </main>
  );
}
