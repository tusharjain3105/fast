import { queueNotification, runPropagation } from "./batch";
import { getActiveEffect, getActiveOwnerId, noteReactiveRead, noteSource } from "./context";
import { getDevtoolsHooks, nextDevId, takePendingDevName } from "./devtools-hooks";
import { isSSR } from "./env";
import { getErrorOwner, runUnowned } from "./owner";
import type { Persist } from "./persist";
import { _persistHook } from "./persist-hook";
import { _serverSignalWritten } from "./request-scope";
import { _makingServerWritable, constantState, ignoredServerWrite } from "./server-writes";
import { sharedStateGuard } from "./shared-state";
import { forEachSnapshot } from "./snapshot";

// Resolve a dot-separated path against a raw object for devtools peek().
function resolvePath(root: object, path: string): unknown {
  if (path === "") return root;
  let current: unknown = root;
  for (const key of path.split(".")) {
    if (current === null || typeof current !== "object") return undefined;
    current = Reflect.get(current as object, key, current);
  }
  return current;
}

export type StoreOptions<T = unknown> = {
  shallow?: boolean;
  /**
   * Keep the whole store across reloads as one value (PRD-140): a key for localStorage,
   * or `{ key, storage, version, migrate }`. "cookie" storage is rendered by the server.
   */
  persist?: Persist<T>;
};

// A stored value can stand for a store when it is an object of the same kind.
function sameKind(initial: object): (value: unknown) => boolean {
  const array = Array.isArray(initial);
  return (value) => value !== null && typeof value === "object" && Array.isArray(value) === array;
}

function jsonCopy<T>(value: T): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    return value;
  }
}

// Replaces every member of `proxy` with `next`'s, through the proxy, so each changed path notifies.
function replaceMembers(proxy: object, next: object): void {
  if (Array.isArray(proxy) && Array.isArray(next)) {
    proxy.length = next.length;
  } else {
    for (const key of Object.keys(proxy)) {
      if (!Object.hasOwn(next, key)) Reflect.deleteProperty(proxy, key);
    }
  }
  for (const key of Object.keys(next)) Reflect.set(proxy, key, Reflect.get(next, key));
}

// Every store proxy, nested ones included, so bind: on an imported source can
// tell a store member (safe to write) from a plain object's (not reactive).
const storeProxies = new WeakSet<object>();

export function isStoreProxy(value: unknown): boolean {
  return value !== null && typeof value === "object" && storeProxies.has(value);
}

// store<T>(initial, options?) — deep reactive Proxy primitive.
//
// Unlike state(), store() tracks at the individual property level. Reading
// user.first inside a withTracking() scope registers a dependency only for
// that property. Mutating user.last will not trigger effects that only read
// user.first.
//
// Deep by default: nested plain objects and arrays are recursively proxied.
// Pass { shallow: true } to disable deep proxying for performance-sensitive
// cases where property-level granularity on nested objects is not needed.
export function store<T extends object>(initial: T, options?: StoreOptions<NoInfer<T>>): T {
  const shallow = options?.shallow ?? false;
  const persisted =
    options?.persist === undefined
      ? null
      : _persistHook(options.persist, initial, sameKind(initial), jsonCopy);
  const root = persisted === null ? initial : persisted.start;
  // Cookie storage on the server: each request reads its own stored object at the root.
  const serverRoot = persisted?.serverValue ?? null;
  // PRD-117: on the server a store is a constant; only Fast's own stores take writes.
  const serverWritable = _makingServerWritable();

  // Per-property subscriber sets. Key is the full dot-separated path from root.
  // e.g. "address.city" for user.address.city
  const subscribers = new Map<string, Set<() => void>>();

  // Stable notify functions keyed by path — enables batch() deduplication.
  const notifiers = new Map<string, () => void>();

  // WeakMap cache: raw object → its Proxy. Ensures user.address === user.address.
  // Scoped to this store instance so different stores are independent.
  const proxyCache = new WeakMap<object, object>();

  // Dev-only (PRD-116): null unless this is a server store made outside a render.
  const guard = sharedStateGuard("store");

  // Devtools: each tracked property path is its own graph node (e.g.
  // "store#2:address.city"), matching the store's property-level reactivity.
  const __storeId = getDevtoolsHooks() ? nextDevId("store") : "";
  // Compiler-injected variable name (e.g. "user"); path nodes display as "user.address".
  const __storeDevName = getDevtoolsHooks() ? takePendingDevName() : {};
  const __storeName = __storeDevName.name;
  const __registeredPaths = new Set<string>();
  function devNodeId(path: string): string {
    return `${__storeId}:${path}`;
  }
  function ensurePathRegistered(path: string): void {
    const hooks = getDevtoolsHooks();
    if (!hooks || __registeredPaths.has(path)) return;
    __registeredPaths.add(path);
    hooks.register({
      id: devNodeId(path),
      type: "store",
      name: __storeName ? `${__storeName}.${path}` : undefined,
      component: __storeDevName.component,
      peek: () => resolvePath(root, path),
    });
  }

  function getOrCreateSubscribers(path: string): Set<() => void> {
    let set = subscribers.get(path);
    if (!set) {
      set = new Set();
      subscribers.set(path, set);
    }
    return set;
  }

  function getOrCreateNotifier(path: string): () => void {
    let fn = notifiers.get(path);
    if (!fn) {
      // Wrap the effect loop in runPropagation() so that downstream compute()
      // subscriber flushes are deferred until the full invalidation cascade
      // completes (matches the behaviour of state.notify()).
      const notifier = (): void => {
        // Written from inside an owned callback: see state.notify (PRD-95).
        if (getErrorOwner() !== null) {
          runUnowned(notifier);
          return;
        }
        const subs = subscribers.get(path);
        if (subs?.size) {
          runPropagation(() => {
            forEachSnapshot(subs, (e) => {
              e();
            });
          });
        }
      };
      fn = notifier;
      notifiers.set(path, fn);
    }
    return fn;
  }

  function track(path: string): void {
    noteReactiveRead();
    if (isSSR) return;
    const effect = getActiveEffect();
    if (effect !== null) {
      const subscribers = getOrCreateSubscribers(path);
      subscribers.add(effect);
      noteSource(subscribers);
    }
    // Devtools: register this path node and record an edge to the consuming node.
    const hooks = getDevtoolsHooks();
    if (hooks) {
      ensurePathRegistered(path);
      const ownerId = getActiveOwnerId();
      if (ownerId) hooks.recordEdge(devNodeId(path), ownerId);
    }
  }

  function notify(path: string): void {
    queueNotification(getOrCreateNotifier(path));
    // Devtools observer — the path node's value changed.
    const hooks = getDevtoolsHooks();
    if (hooks) {
      ensurePathRegistered(path);
      hooks.recordChange(devNodeId(path));
    }
  }

  function createProxy<O extends object>(target: O, path: string): O {
    // Return cached Proxy if available — same raw object always returns same Proxy.
    const cached = proxyCache.get(target);
    if (cached) return cached as O;

    // Only the root of a server cookie store reads through to the request's object.
    const requestRoot = path === "" ? serverRoot : null;
    function source(obj: O): O {
      if (requestRoot === null || !isSSR) return obj;
      return (requestRoot() as O | undefined) ?? obj;
    }

    const handler: ProxyHandler<O> = {
      get(target, key) {
        const obj = source(target);
        const value = Reflect.get(obj, key, obj);

        // Skip Symbol keys — they are internal JS machinery (Symbol.iterator,
        // Symbol.toPrimitive, etc.). We do not track them as reactive dependencies
        // because they are not developer-visible data properties.
        if (typeof key === "symbol") return value;

        const fullPath = path ? `${path}.${String(key)}` : String(key);

        // Only track non-function values. Functions are methods on the object
        // (e.g. array.push) and tracking them as dependencies would cause
        // spurious re-runs.
        if (typeof value !== "function") {
          track(fullPath);
        }

        // Deep proxy: wrap plain objects and arrays recursively.
        // Arrays are plain objects (typeof === 'object'), so they are covered.
        if (!shallow && value !== null && typeof value === "object") {
          return createProxy(value as object, fullPath);
        }

        return value;
      },

      // An unguarded store keeps setMember itself, with no check in its write path.
      set: guard === null ? setMember : guardedSetMember,

      // Array mutators (shift, splice) delete trailing indexes: a server store
      // refuses those too, or its array is left half mutated.
      deleteProperty(obj, key) {
        if (isSSR && constantState && !serverWritable) {
          ignoredServerWrite("store", memberPath(key));
          return true;
        }
        const deleted = Reflect.deleteProperty(obj, key);
        persisted?.written();
        return deleted;
      },

      // Object.defineProperty and Object.setPrototypeOf reach the target past
      // the set trap, so a server store refuses them too.
      defineProperty(obj, key, descriptor) {
        if (isSSR && constantState && !serverWritable) {
          ignoredServerWrite("store", memberPath(key));
          // Reporting success is refused by the Proxy invariants for a
          // non-configurable or new member on a sealed target; false makes
          // Object.defineProperty throw, and the store is untouched either way.
          return (
            descriptor.configurable !== false &&
            (Reflect.isExtensible(obj) || Object.hasOwn(obj, key))
          );
        }
        return Reflect.defineProperty(obj, key, descriptor);
      },

      setPrototypeOf(obj, prototype) {
        if (isSSR && constantState && !serverWritable) {
          ignoredServerWrite("store", path === "" ? "[[Prototype]]" : `${path}.[[Prototype]]`);
          return Reflect.isExtensible(obj) || Reflect.getPrototypeOf(obj) === prototype;
        }
        return Reflect.setPrototypeOf(obj, prototype);
      },
    };
    if (requestRoot !== null) {
      handler.has = (obj, key) => Reflect.has(source(obj), key);
      handler.ownKeys = (obj) => Reflect.ownKeys(source(obj));
      handler.getOwnPropertyDescriptor = (obj, key) => {
        const descriptor = Reflect.getOwnPropertyDescriptor(source(obj), key);
        // A member the request's object has and the initial lacks must be reported
        // configurable, or the Proxy invariants reject it.
        return descriptor === undefined ? undefined : { ...descriptor, configurable: true };
      };
    }
    const proxy = new Proxy(target, handler);

    function memberPath(key: string | symbol): string {
      return path ? `${path}.${String(key)}` : String(key);
    }

    function guardedSetMember(obj: O, key: string | symbol, value: unknown): boolean {
      guard?.();
      return setMember(obj, key, value);
    }

    function setMember(obj: O, key: string | symbol, value: unknown): boolean {
      if (isSSR && constantState && !serverWritable) {
        ignoredServerWrite("store", memberPath(key));
        return true;
      }
      const oldValue = Reflect.get(obj, key, obj);

      // Skip notification if value is identical — avoids unnecessary re-runs.
      if (Object.is(oldValue, value)) return true;

      // For arrays, capture length before mutation. Setting an index beyond
      // the current length (e.g. via push) implicitly updates the raw array's
      // length before any explicit length assignment. We detect this and also
      // notify length subscribers so effects tracking .length re-run correctly.
      const isArray = Array.isArray(obj);
      const oldLength = isArray ? (obj as unknown[]).length : -1;

      const result = Reflect.set(obj, key, value);
      // Server computes track nothing: a new epoch makes them re-read this write.
      if (isSSR) _serverSignalWritten();

      if (typeof key !== "symbol") {
        const fullPath = path ? `${path}.${String(key)}` : String(key);
        notify(fullPath);

        // Implicit length change: notify length subscribers when an index write
        // caused the raw array length to change (e.g. list[3] = 'x' on a
        // 3-element array). Skipped if we already notified length directly.
        if (isArray) {
          const newLength = (obj as unknown[]).length;
          const lengthPath = path ? `${path}.length` : "length";
          if (newLength !== oldLength && fullPath !== lengthPath) {
            notify(lengthPath);
          }
        }
      }

      persisted?.written();
      return result;
    }

    proxyCache.set(target, proxy);
    storeProxies.add(proxy);
    return proxy;
  }

  const proxy = createProxy(root, "");
  persisted?.connect({
    apply: (value) => replaceMembers(proxy, value),
    current: () => root,
  });
  return proxy;
}
