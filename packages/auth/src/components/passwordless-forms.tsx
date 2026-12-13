import { compute, form, navigate, Show, state } from "@fast/core";

import { activeAuthBasePath, authEndpoint, getActiveAuth } from "../active-auth";
import type { AuthInstance } from "../types";

const MAX_OTP_ATTEMPTS = 3;

interface PasswordlessProps {
  redirectTo?: string;
  class?: string;
  // oxlint-disable-next-line typescript/no-explicit-any -- style accepts an object or string
  style?: any;
  labelClass?: string;
  inputClass?: string;
  buttonClass?: string;
  errorClass?: string;
  auth?: AuthInstance;
}

function errorText(submitError: unknown): string {
  return submitError instanceof Error ? submitError.message : String(submitError ?? "");
}

/** Single-email form → POST /auth/sign-in/magic-link, then a confirmation state. */
export function MagicLinkForm(props: PasswordlessProps): Node {
  const redirectTo = props.redirectTo ?? "/";
  const sent = state(false);
  const basePath = props.auth ? (props.auth.basePath ?? "/auth") : activeAuthBasePath();

  const f = form({
    fields: { email: { value: "" } },
    onSubmit: async (values) => {
      const res = await fetch(authEndpoint(basePath, "/sign-in/magic-link"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: String(values.email), callbackURL: redirectTo }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) throw new Error(data?.message ?? data?.error ?? "Failed to send magic link");
      sent.value = true;
    },
  });

  const formView = (
    <form>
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
      <button
        type="submit"
        class={props.buttonClass}
        disabled={compute(() => f.submitting)}
        onClick={(e: Event) => {
          e.preventDefault();
          f.submit();
        }}
      >
        {compute(() => (f.submitting ? "Sending…" : "Send magic link"))}
      </button>
      <Show when={compute(() => f.submitError != null)}>
        <p class={props.errorClass} role="alert">
          {compute(() => errorText(f.submitError))}
        </p>
      </Show>
    </form>
  );

  return (
    <div class={props.class} style={props.style}>
      <Show when={compute(() => sent.value)} fallback={formView}>
        <p>Check your email for a sign-in link.</p>
      </Show>
    </div>
  );
}

export interface OTPFormProps extends PasswordlessProps {
  /** Delivery channel. Only "email" is implemented; "sms" is reserved. */
  via?: "email" | "sms";
}

/** Two-step OTP form: request a code, then verify it (with attempt lockout). */
export function OTPForm(props: OTPFormProps): Node {
  const auth = props.auth ?? getActiveAuth();
  const redirectTo = props.redirectTo ?? "/";
  const step = state<"request" | "verify">("request");
  const email = state("");
  const attemptsLeft = state(MAX_OTP_ATTEMPTS);

  const requestForm = form({
    fields: { email: { value: "" } },
    onSubmit: async (values) => {
      const target = String(values.email);
      const res = await fetch(authEndpoint(auth.basePath, "/email-otp/send-verification-otp"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: target, type: "sign-in" }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) throw new Error(data?.message ?? data?.error ?? "Failed to send code");
      email.value = target;
      step.value = "verify";
    },
  });

  const verifyForm = form({
    fields: { otp: { value: "" } },
    onSubmit: async (values) => {
      const res = await fetch(authEndpoint(auth.basePath, "/sign-in/email-otp"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.value, otp: String(values.otp) }),
      });
      const data = (await res.json()) as {
        user?: AuthInstance["user"]["value"];
        session?: AuthInstance["session"]["value"];
      };
      if (!res.ok) {
        attemptsLeft.value = attemptsLeft.value - 1;
        throw new Error(
          attemptsLeft.value <= 0
            ? "Too many attempts. Please request a new code."
            : `Invalid code. ${attemptsLeft.value} attempt(s) remaining.`,
        );
      }
      if (data.user) auth.user.value = data.user;
      if (data.session) auth.session.value = data.session;
      navigate(redirectTo);
    },
  });

  const requestView = (
    <form>
      <label class={props.labelClass}>
        Email
        <input
          class={props.inputClass}
          type="email"
          aria-label="Email"
          onInput={(e: Event) => {
            requestForm.email.value = (e.target as HTMLInputElement).value;
          }}
        />
      </label>
      <button
        type="submit"
        class={props.buttonClass}
        disabled={compute(() => requestForm.submitting)}
        onClick={(e: Event) => {
          e.preventDefault();
          requestForm.submit();
        }}
      >
        {compute(() => (requestForm.submitting ? "Sending…" : "Send code"))}
      </button>
      <Show when={compute(() => requestForm.submitError != null)}>
        <p class={props.errorClass} role="alert">
          {compute(() => errorText(requestForm.submitError))}
        </p>
      </Show>
    </form>
  );

  const verifyView = (
    <form>
      <label class={props.labelClass}>
        Verification code
        <input
          class={props.inputClass}
          name="otp"
          type="text"
          inputmode="numeric"
          aria-label="Verification code"
          onInput={(e: Event) => {
            verifyForm.otp.value = (e.target as HTMLInputElement).value;
          }}
        />
      </label>
      <button
        type="submit"
        class={props.buttonClass}
        disabled={compute(() => verifyForm.submitting || attemptsLeft.value <= 0)}
        onClick={(e: Event) => {
          e.preventDefault();
          verifyForm.submit();
        }}
      >
        {compute(() => (verifyForm.submitting ? "Verifying…" : "Verify"))}
      </button>
      <Show when={compute(() => verifyForm.submitError != null)}>
        <p class={props.errorClass} role="alert">
          {compute(() => errorText(verifyForm.submitError))}
        </p>
      </Show>
    </form>
  );

  return (
    <div class={props.class} style={props.style}>
      <Show when={compute(() => step.value === "verify")} fallback={requestView}>
        {verifyView}
      </Show>
    </div>
  );
}
