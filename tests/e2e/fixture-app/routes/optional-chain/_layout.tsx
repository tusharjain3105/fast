// PRD-114: the layout the user reported, reading an imported compute() with ?.
// and showing its body only while !!authPreset holds.
import { Show, type LayoutProps } from "@fast/core";

import authMode, { authPreset } from "../../stores/auth-preset.store";

export default function OptionalChainLayout({ children }: LayoutProps) {
  return (
    <div data-testid="optional-chain-layout">
      <button data-testid="mode-login" onClick={() => (authMode.value = "login")}>
        login
      </button>
      <button data-testid="mode-signup" onClick={() => (authMode.value = "signup")}>
        signup
      </button>
      <button data-testid="mode-none" onClick={() => (authMode.value = null)}>
        none
      </button>
      <p data-testid="mode-is-login">{authMode === "login" ? "yes" : "no"}</p>
      <Show when={!!authPreset}>
        <div data-testid="imported-shown">
          <p data-testid="imported-heading">{authPreset?.value?.heading}</p>
          <a data-testid="imported-link" href={authPreset?.value?.footer.link.href}>
            {authPreset?.value?.footer.link.label}
          </a>
        </div>
      </Show>
      {children}
    </div>
  );
}
