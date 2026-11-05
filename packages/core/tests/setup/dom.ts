import { afterAll } from "bun:test";

import { GlobalRegistrator } from "@happy-dom/global-registrator";

// happy-dom replaces Request, Headers, Response, fetch, setTimeout and more on
// globalThis. `bun test packages/core` runs every file in one process, so a DOM file
// that left it registered handed later server tests a browser Request that drops
// Cookie and Sec-Fetch-* headers. Unregistering is no cure: it closes the window,
// and src modules that cached the first document (event delegation, the router)
// then point at a dead one. So one window is made per process, and its globals are
// put on for each DOM file and taken off when that file ends.

let windowGlobals: Map<PropertyKey, PropertyDescriptor> | null = null;
const nativeGlobals = new Map<PropertyKey, PropertyDescriptor | undefined>();
let attached = false;

function sameDescriptor(a: PropertyDescriptor | undefined, b: PropertyDescriptor): boolean {
  if (a === undefined) return false;
  return Object.is(a.value, b.value) && Object.is(a.get, b.get) && Object.is(a.set, b.set);
}

function attachDom(): void {
  if (windowGlobals !== null) {
    for (const [key, descriptor] of windowGlobals)
      Object.defineProperty(globalThis, key, descriptor);
    return;
  }
  const before = new Map<PropertyKey, PropertyDescriptor | undefined>();
  for (const key of Reflect.ownKeys(globalThis)) {
    before.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }
  GlobalRegistrator.register();
  windowGlobals = new Map();
  for (const key of Reflect.ownKeys(globalThis)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    if (descriptor === undefined || sameDescriptor(before.get(key), descriptor)) continue;
    windowGlobals.set(key, descriptor);
    nativeGlobals.set(key, before.get(key));
  }
}

function detachDom(): void {
  for (const [key, descriptor] of nativeGlobals) {
    if (descriptor === undefined) Reflect.deleteProperty(globalThis, key);
    else Object.defineProperty(globalThis, key, descriptor);
  }
  attached = false;
}

/** Puts happy-dom on globalThis for the calling test file. Call at module top level. */
export function useDom(): void {
  if (attached) return;
  attachDom();
  attached = true;
  afterAll(detachDom);
}
