import { compute, Show, url, type LayoutProps } from "@fast/core";

import {
  authModeFromUrl,
  authPreset,
  authStore,
  presetFor,
  urlModeCompute,
} from "../../stores/server-auth.store";

const layoutModuleId = Math.random().toString(36).slice(2, 8);

// The unsafe reads (a module store written by the pages, a module-level compute)
// next to the safe ones (a compute made here, url read directly).
export default function ServerAuthLayout({ children }: LayoutProps) {
  const localMode = compute(authModeFromUrl);
  return (
    <div data-testid="server-auth-layout">
      <Show when={!!authPreset}>
        <h1 data-testid="unsafe-heading">{authPreset?.value?.heading}</h1>
      </Show>
      <Show when={urlModeCompute.value === "login"}>
        <p data-testid="login-only">forgot your password?</p>
      </Show>
      <p data-testid="raw-mode">{authStore.mode}</p>
      <p data-testid="layout-id">{layoutModuleId}</p>
      <p data-testid="module-compute-heading">{presetFor(urlModeCompute.value).heading}</p>
      <p data-testid="local-compute-heading">{presetFor(localMode.value).heading}</p>
      <a data-testid="local-compute-switch" href={presetFor(localMode.value).switchHref}>
        {presetFor(localMode.value).switchLabel}
      </a>
      <p data-testid="url-heading">
        {url.pathname.endsWith("/login") ? "Log in to your account" : "Create a new account"}
      </p>
      <a data-testid="to-login" href="/server-auth/login">
        login
      </a>
      <a data-testid="to-signup" href="/server-auth/signup">
        signup
      </a>
      {children}
    </div>
  );
}
