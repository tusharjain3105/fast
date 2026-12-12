import { compute, form, navigate, Show, state } from "@fast/core";

import { getActiveAuth } from "../active-auth";
import type { AuthFormClient, AuthInstance } from "../types";

export interface SignUpProps {
  providers?: string[];
  redirectTo?: string;
  /** When true, show a "check your email" state instead of navigating. */
  requireEmailVerification?: boolean;
  class?: string;
  // oxlint-disable-next-line typescript/no-explicit-any -- style accepts an object or string
  style?: any;
  labelClass?: string;
  inputClass?: string;
  buttonClass?: string;
  errorClass?: string;
  auth?: AuthFormClient;
}

export function SignUp(props: SignUpProps): Node {
  const auth = props.auth ?? getActiveAuth();
  const redirectTo = props.redirectTo ?? "/";
  // "form" while collecting input; "verify" after a verification-required sign-up.
  const view = state<"form" | "verify">("form");

  const f = form({
    fields: {
      name: { value: "" },
      email: { value: "" },
      password: { value: "" },
      confirmPassword: { value: "" },
    },
    onSubmit: async (values) => {
      const password = String(values.password);
      if (password !== String(values.confirmPassword)) {
        throw new Error("Passwords do not match");
      }
      const res = await fetch(`${auth.basePath ?? "/auth"}/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: String(values.email),
          password,
          name: String(values.name),
        }),
      });
      const data = (await res.json()) as {
        user?: AuthInstance["user"]["value"];
        session?: AuthInstance["session"]["value"];
        message?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data?.message ?? data?.error ?? "Sign up failed");
      if (props.requireEmailVerification) {
        view.value = "verify";
        return;
      }
      if (data.user) auth.user.value = data.user;
      if (data.session) auth.session.value = data.session;
      navigate(redirectTo);
    },
  });

  const formView = (
    <form method="post">
      <label class={props.labelClass}>
        Name
        <input
          class={props.inputClass}
          name="name"
          type="text"
          aria-label="Name"
          onInput={(e: Event) => {
            f.name.value = (e.target as HTMLInputElement).value;
          }}
        />
      </label>
      <label class={props.labelClass}>
        Email
        <input
          class={props.inputClass}
          type="email"
          aria-label="Email"
          onInput={(e: Event) => {
            f.email.value = (e.target as HTMLInputElement).value;
          }}
        />
      </label>
      <label class={props.labelClass}>
        Password
        <input
          class={props.inputClass}
          name="password"
          type="password"
          aria-label="Password"
          onInput={(e: Event) => {
            f.password.value = (e.target as HTMLInputElement).value;
          }}
        />
      </label>
      <label class={props.labelClass}>
        Confirm password
        <input
          class={props.inputClass}
          name="confirmPassword"
          type="password"
          aria-label="Confirm password"
          onInput={(e: Event) => {
            f.confirmPassword.value = (e.target as HTMLInputElement).value;
          }}
        />
      </label>
      <button
        type="submit"
        class={props.buttonClass}
        disabled={compute(() => f.submitting)}
        onClick={(e: Event) => {
          e.preventDefault();
          f.submit();
        }}
      >
        {compute(() => (f.submitting ? "Creating account…" : "Sign up"))}
      </button>
      <Show when={compute(() => f.submitError != null)}>
        <p class={props.errorClass} role="alert">
          {compute(() =>
            f.submitError instanceof Error ? f.submitError.message : String(f.submitError ?? ""),
          )}
        </p>
      </Show>
    </form>
  );

  return (
    <div class={props.class} style={props.style}>
      <Show when={compute(() => view.value === "verify")} fallback={formView}>
        <p>Check your email to confirm your account.</p>
      </Show>
    </div>
  );
}
