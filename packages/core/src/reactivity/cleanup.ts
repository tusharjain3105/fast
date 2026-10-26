// Cleanup scopes (PRD-141). Each part of the page that can be removed (a <Show>
// branch, a <Switch> case, a <For> row, an Outlet page or layout, a <Lazy>, the
// app root) renders inside its own scope. query(), live(), channel(), compute()
// and the bindings h() and control flow subscribe while a scope is current
// register with it, and disposing the scope disposes them, innermost first.
//
// Nothing registers on the server (each request's state ends with it, PRD-117),
// nor outside every scope: module-level work lives for the page.

import { isSSR } from "./env";

export type CleanupScope = {
  parent: CleanupScope | null;
  children: Set<CleanupScope> | null;
  cleanups: (() => void)[] | null;
  // Joined to the parent on the first registration, so a scope that never holds
  // anything (most compute runs) costs its parent nothing.
  attached: boolean;
  disposed: boolean;
};

let currentScope: CleanupScope | null = null;

export function getCleanupScope(): CleanupScope | null {
  return currentScope;
}

export function createCleanupScope(parent: CleanupScope | null): CleanupScope {
  return { parent, children: null, cleanups: null, attached: false, disposed: false };
}

export function runInCleanupScope<T>(scope: CleanupScope | null, fn: () => T): T {
  const previous = currentScope;
  currentScope = scope;
  try {
    return fn();
  } finally {
    currentScope = previous;
  }
}

// A build that throws leaves nothing on screen, so what it made goes at once.
export function buildInCleanupScope<T>(scope: CleanupScope, build: () => T): T {
  try {
    return runInCleanupScope(scope, build);
  } catch (err) {
    disposeScope(scope);
    throw err;
  }
}

function attach(scope: CleanupScope): void {
  if (scope.attached) return;
  scope.attached = true;
  const parent = scope.parent;
  if (parent === null) return;
  attach(parent);
  // Late work for a part already gone, such as a compute read after its branch closed.
  if (parent.disposed) {
    scope.disposed = true;
    return;
  }
  parent.children ??= new Set();
  parent.children.add(scope);
}

/** True once `scope` or a part enclosing it is disposed: what it held is off the page. */
export function isScopeGone(scope: CleanupScope | null): boolean {
  for (let current = scope; current !== null; current = current.parent) {
    if (current.disposed) return true;
  }
  return false;
}

/** Registers `fn` to run when the current scope is disposed. Outside every scope, and on the server, it does nothing. */
export function onScopeDispose(fn: () => void): void {
  const scope = currentScope;
  if (scope === null || isSSR) return;
  attach(scope);
  if (scope.disposed) {
    runCleanup(fn);
    return;
  }
  scope.cleanups ??= [];
  scope.cleanups.push(fn);
}

/** Disposes nested scopes first, newest first, then this scope's own work, last registered first. Safe to call twice. */
export function disposeScope(scope: CleanupScope | null): void {
  if (scope === null || scope.disposed) return;
  scope.disposed = true;
  const children = scope.children;
  scope.children = null;
  if (children !== null) {
    const nested = Array.from(children);
    for (let i = nested.length - 1; i >= 0; i--) disposeScope(nested[i] as CleanupScope);
  }
  const cleanups = scope.cleanups;
  scope.cleanups = null;
  if (cleanups !== null) {
    for (let i = cleanups.length - 1; i >= 0; i--) runCleanup(cleanups[i] as () => void);
  }
  const parent = scope.parent;
  if (scope.attached && parent !== null && !parent.disposed) parent.children?.delete(scope);
}

// One failing cleanup must not keep the rest of the part alive.
function runCleanup(fn: () => void): void {
  try {
    fn();
  } catch (err) {
    console.error("[fast] a cleanup threw while its part of the page was removed:", err);
  }
}
