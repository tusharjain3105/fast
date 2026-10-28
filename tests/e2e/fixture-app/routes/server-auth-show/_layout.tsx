import { Show, url, type LayoutProps } from "@fast/core";

import { authPreset, authStore } from "../../stores/server-auth-show.store";

// PRD-118: the reported layout. Its whole markup, {children} included, sits in a
// <Show> that is false on the server and true in the browser.
export default function ServerAuthShowLayout({ children }: LayoutProps) {
  authStore.mode = url.pathname.endsWith("/login") ? "login" : "signup";
  return (
    <Show when={!!authPreset}>
      <div data-testid="show-layout">
        <h1 data-testid="show-heading">{authPreset?.value?.heading}</h1>
        {children}
      </div>
    </Show>
  );
}
