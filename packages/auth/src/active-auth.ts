import type { AuthInstance } from "./types";

// Module-level "active" auth instance so UI components can read the configured
// providers + reactive state without a prop. createAuth() registers itself here;
// components fall back to this when no `auth` prop is passed.
let activeAuth: AuthInstance | null = null;

export function setActiveAuth(instance: AuthInstance): void {
  activeAuth = instance;
}

export function activeAuthBasePath(): string {
  return activeAuth?.basePath ?? "/auth";
}

export function normalizeAuthBasePath(basePath: string | undefined): string {
  const path = basePath ?? "/auth";
  let start = 0;
  let end = path.length;
  while (start < end && path[start] === "/") start++;
  while (end > start && path[end - 1] === "/") end--;
  return `/${path.slice(start, end)}`;
}

export function authEndpoint(basePath: string | undefined, endpoint: `/${string}`): string {
  const prefix = normalizeAuthBasePath(basePath);
  return prefix.length === 1 ? endpoint : `${prefix}${endpoint}`;
}

export function getActiveAuth(): AuthInstance {
  if (!activeAuth) {
    throw new Error(
      "No active auth instance. Call createAuth() before using Fast auth UI components, " +
        "or pass an explicit `auth` prop.",
    );
  }
  return activeAuth;
}

/** Test-only: clears the active instance between tests. */
export function _resetActiveAuth(): void {
  activeAuth = null;
}
