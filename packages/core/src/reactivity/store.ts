import { queueNotification, runPropagation } from "./batch";
import { getActiveEffect, getActiveOwnerId, noteReactiveRead, noteSource } from "./context";
import { getDevtoolsHooks, nextDevId, takePendingDevName } from "./devtools-hooks";
import { isSSR } from "./env";
import { getErrorOwner, runUnowned } from "./owner";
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

export type StoreOptions = { shallow?: boolean };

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
export function store<T extends object>(initial: T, options?: StoreOptions): T {
  const shallow = options?.shallow ?? false;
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
      peek: () => resolvePath(initial, path),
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

    const proxy = new Proxy(target, {
      get(obj, key) {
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
        return Reflect.deleteProperty(obj, key);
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
    });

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

      return result;
    }

    proxyCache.set(target, proxy);
    storeProxies.add(proxy);
    return proxy;
  }

  return createProxy(initial, "");
}
