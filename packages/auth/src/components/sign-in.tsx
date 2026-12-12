import { compute, form, navigate, Show } from "@fast/core";

import { getActiveAuth } from "../active-auth";
import type { AuthFormClient, AuthInstance } from "../types";
import { OAuthButtons } from "./oauth-buttons";

const PASSWORDLESS = new Set(["magicLink", "otp"]);

export interface SignInProps {
  /** Provider ids to offer. Defaults to all configured providers. */
  providers?: string[];
  /** Where to navigate after a successful sign-in. */
  redirectTo?: string;
  class?: string;
  // oxlint-disable-next-line typescript/no-explicit-any -- style accepts an object or string
  style?: any;
  labelClass?: string;
  inputClass?: string;
  buttonClass?: string;
  errorClass?: string;
  auth?: AuthFormClient;
  /** Redirect seam forwarded to OAuthButtons (testing). */
  redirect?: (url: string) => void;
}

export function SignIn(props: SignInProps): Node {
  const auth = props.auth ?? getActiveAuth();
  const configured = new Set(auth.providers);
  const active = (props.providers ?? auth.providers).filter((id) => configured.has(id));
  const showEmail = active.includes("email");
  const oauthProviders = active.filter((id) => id !== "email" && !PASSWORDLESS.has(id));
  const redirectTo = props.redirectTo ?? "/";

  const f = form({
    fields: { email: { value: "" }, password: { value: "" } },
    onSubmit: async (values) => {
      const res = await fetch(`${auth.basePath ?? "/auth"}/sign-in/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: String(values.email), password: String(values.password) }),
      });
      const data = (await res.json()) as {
        user?: AuthInstance["user"]["value"];
        session?: AuthInstance["session"]["value"];
        message?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data?.message ?? data?.error ?? "Sign in failed");
      if (data.user) auth.user.value = data.user;
      if (data.session) auth.session.value = data.session;
      navigate(redirectTo);
    },
  });

  return (
    <div class={props.class} style={props.style}>
      {showEmail ? (
        <form method="post">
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
              type="password"
              aria-label="Password"
              onInput={(e: Event) => {
                f.password.value = (e.target as HTMLInputElement).value;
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
            {compute(() => (f.submitting ? "Signing in…" : "Sign in"))}
          </button>
          <Show when={compute(() => f.submitError != null)}>
            <p class={props.errorClass} role="alert">
              {compute(() =>
                f.submitError instanceof Error
                  ? f.submitError.message
                  : String(f.submitError ?? ""),
              )}
            </p>
          </Show>
        </form>
      ) : null}
      {oauthProviders.length > 0 ? (
        <OAuthButtons
          providers={oauthProviders}
          redirectTo={redirectTo}
          class={props.class}
          buttonClass={props.buttonClass}
          labelClass={props.labelClass}
          auth={auth}
          redirect={props.redirect}
        />
      ) : null}
    </div>
  );
}
