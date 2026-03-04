import { queueNotification, runPropagation } from "./batch";
import { getActiveEffect } from "./context";
import { isSSR } from "./env";

export type StoreOptions = { shallow?: boolean };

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

  // Per-property subscriber sets. Key is the full dot-separated path from root.
  // e.g. "address.city" for user.address.city
  const subscribers = new Map<string, Set<() => void>>();

  // Stable notify functions keyed by path — enables batch() deduplication.
  const notifiers = new Map<string, () => void>();

  // WeakMap cache: raw object → its Proxy. Ensures user.address === user.address.
  // Scoped to this store instance so different stores are independent.
  const proxyCache = new WeakMap<object, object>();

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
      fn = () => {
        const subs = subscribers.get(path);
        if (subs?.size) {
          runPropagation(() => {
            Array.from(subs).forEach((e) => {
              e();
            });
          });
        }
      };
      notifiers.set(path, fn);
    }
    return fn;
  }

  function track(path: string): void {
    if (isSSR) return;
    const effect = getActiveEffect();
    if (effect !== null) {
      getOrCreateSubscribers(path).add(effect);
    }
  }

  function notify(path: string): void {
    queueNotification(getOrCreateNotifier(path));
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

      set(obj, key, value) {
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
      },
    });

    proxyCache.set(target, proxy);
    return proxy;
  }

  return createProxy(initial, "");
}
