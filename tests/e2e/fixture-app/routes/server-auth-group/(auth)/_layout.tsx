import { Show, url, type LayoutProps } from "@fast/core";

import { authPreset, authStore } from "../../../stores/server-auth-show.store";

// PRD-119: server-auth-show's layout under a route group. The warning's ignored
// write must name routes/server-auth-group/(auth)/_layout.tsx, group folder kept.
export default function ServerAuthGroupLayout({ children }: LayoutProps) {
  authStore.mode = url.pathname.endsWith("/login") ? "login" : "signup";
  return (
    <Show when={!!authPreset}>
      <div data-testid="group-layout">
        <h1 data-testid="group-heading">{authPreset?.value?.heading}</h1>
        {children}
      </div>
    </Show>
  );
}
