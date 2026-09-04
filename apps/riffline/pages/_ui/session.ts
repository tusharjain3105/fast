import { store } from "@fast/core";

import { api } from "./api";
import type { MeResponse } from "./types";

/**
 * Who is signed in, as seen by the client.
 *
 * Module-level, so every page and the layout share one copy and signing in
 * updates the nav without a reload. It is a convenience for deciding which
 * controls to render: every route re-checks permissions server-side, and this
 * store is never the thing that authorises an action.
 */
export const viewer = store<{
  user: MeResponse["user"];
  permissions: string[];
  loaded: boolean;
}>({
  user: null,
  permissions: [],
  loaded: false,
});

export async function refreshViewer(): Promise<void> {
  try {
    const me = await api<MeResponse>("/api/auth/me");
    viewer.user = me.user;
    viewer.permissions = me.permissions;
  } catch {
    // Signed out is the safe reading of a failed identity check.
    viewer.user = null;
    viewer.permissions = [];
  } finally {
    // Set last and always, so a spinner keyed on `loaded` cannot hang forever
    // when the request fails.
    viewer.loaded = true;
  }
}

export function may(permission: string): boolean {
  return viewer.permissions.includes(permission);
}
