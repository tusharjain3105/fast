import { state } from "@fast/core";

import { getActiveAuth } from "../active-auth";
import type { AuthFormClient } from "../types";

// Default human labels per provider. Doubles as the allow-list of renderable
// OAuth provider ids (anything not here is ignored).
const PROVIDER_LABELS: Record<string, string> = {
  google: "Continue with Google",
  github: "Continue with GitHub",
  discord: "Continue with Discord",
  twitter: "Continue with Twitter",
  apple: "Continue with Apple",
  microsoft: "Continue with Microsoft",
};

export interface OAuthButtonsProps {
  /** Provider ids to render. Defaults to all configured providers. */
  providers?: string[];
  /** Post-login redirect, passed as callbackURL. */
  redirectTo?: string;
  class?: string;
  labelClass?: string;
  buttonClass?: string;
  /** Override the active auth instance. */
  auth?: AuthFormClient;
  /** Redirect seam (defaults to window.location); overridable for tests. */
  redirect?: (url: string) => void;
}

export function OAuthButtons(props: OAuthButtonsProps): Node {
  const auth = props.auth ?? getActiveAuth();
  const configured = new Set(auth.providers);
  const requested = props.providers ?? auth.providers;
  // Render only known OAuth providers that are actually configured.
  const active = requested.filter((id) => id in PROVIDER_LABELS && configured.has(id));
  const redirectTo = props.redirectTo ?? "/";
  const doRedirect =
    props.redirect ??
    ((url: string) => {
      window.location.href = url;
    });

  return (
    <div class={props.class}>
      {active.map((provider) => {
        const loading = state(false);
        const onClick = async (): Promise<void> => {
          loading.value = true;
          try {
            const res = await fetch(`${auth.basePath ?? "/auth"}/sign-in/social`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ provider, callbackURL: redirectTo }),
            });
            const data = (await res.json()) as { url?: string };
            if (data.url) doRedirect(data.url);
          } finally {
            loading.value = false;
          }
        };
        return (
          <button
            type="button"
            class={props.buttonClass}
            data-provider={provider}
            aria-label={PROVIDER_LABELS[provider]}
            disabled={loading}
            onClick={onClick}
          >
            <span class={props.labelClass}>{PROVIDER_LABELS[provider]}</span>
          </button>
        );
      })}
    </div>
  );
}
