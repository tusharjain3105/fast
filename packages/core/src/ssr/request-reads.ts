// Records what a cache fill reads from the request (PRD-105).
//
// A static, ISR or PPR page is filled once and served to everyone, so a fill
// that read a cookie, a header or the session would hand one visitor's data to
// the next. The fill runs against these wrappers instead of the real request and
// context; any read lands in `reads()` and the result is not cached.

import type { FastServerContext } from "../server/context";

export interface TrackedRequest {
  request: Request;
  context: FastServerContext | undefined;
  reads(): readonly string[];
}

const NAMED_HEADER_READS = new Set<PropertyKey>(["get", "has"]);
const BODY_READS = new Set<PropertyKey>([
  "text",
  "json",
  "formData",
  "arrayBuffer",
  "blob",
  "bytes",
]);

export function trackRequestReads(
  request: Request,
  context: FastServerContext | undefined,
): TrackedRequest {
  const reads: string[] = [];

  function record(what: string): void {
    reads.push(what);
  }

  function trackHeaders(headers: Headers): Headers {
    return new Proxy(headers, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== "function") return value;
        const method = value as (...args: unknown[]) => unknown;
        if (NAMED_HEADER_READS.has(key)) {
          return (name: string) => {
            record(`header "${String(name).toLowerCase()}"`);
            return method.call(target, name);
          };
        }
        // Mutators are not reads; everything else enumerates the headers.
        if (key === "set" || key === "append" || key === "delete") return method.bind(target);
        return (...args: unknown[]) => {
          record("headers");
          return method.apply(target, args);
        };
      },
    });
  }

  function trackRequest(real: Request): Request {
    const headers = trackHeaders(real.headers);
    return new Proxy(real, {
      get(target, key) {
        if (key === "headers") return headers;
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== "function") return value;
        const method = value as (...args: unknown[]) => unknown;
        if (BODY_READS.has(key)) {
          return (...args: unknown[]) => {
            record("body");
            return method.apply(target, args);
          };
        }
        return method.bind(target);
      },
    });
  }

  const trackedRequest = trackRequest(request);

  function trackContext(real: FastServerContext): FastServerContext {
    const cookies: FastServerContext["cookies"] = {
      get(name) {
        record(`cookie "${name}"`);
        return real.cookies.get(name);
      },
      set: (name, value, options) => real.cookies.set(name, value, options),
      delete: (name) => real.cookies.delete(name),
    };
    const headers = new Proxy(real.headers, {
      get(target, key) {
        if (typeof key === "string") record(`header "${key.toLowerCase()}"`);
        return Reflect.get(target, key);
      },
      ownKeys(target) {
        record("headers");
        return Reflect.ownKeys(target);
      },
    });
    const contextRequest = Object.is(real.request, request)
      ? trackedRequest
      : trackRequest(real.request);
    return new Proxy(real, {
      get(target, key) {
        if (key === "cookies") return cookies;
        if (key === "headers") return headers;
        if (key === "request") return contextRequest;
        if (key === "session" || key === "user") record(key);
        return Reflect.get(target, key);
      },
      set(target, key, value) {
        return Reflect.set(target, key, value);
      },
    });
  }

  return {
    request: trackedRequest,
    context: context === undefined ? undefined : trackContext(context),
    reads: () => reads,
  };
}
