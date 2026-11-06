// What the server keeps for the one response it is answering (PRD-153): the cookie jar
// the request's contexts write to (PRD-78) and the inline sources its pages need (PRD-77).
// One AsyncLocalStorage holds both, so a request opens one scope for them, not two.

import { AsyncLocalStorage } from "node:async_hooks";

import type { InlineSources } from "../ssr/inline-sources";
import type { ResponseCookies } from "./cookie";

export interface ResponseScope {
  cookies: ResponseCookies | undefined;
  inline: InlineSources[] | undefined;
}

const storage = new AsyncLocalStorage<ResponseScope>();

/** The scope of the response being answered; undefined outside one. Internal. */
export function _responseScope(): ResponseScope | undefined {
  return storage.getStore();
}

/** Runs `fn` answering with `scope`. Internal. */
export function _runInResponseScope<T>(scope: ResponseScope, fn: () => T): T {
  return storage.run(scope, fn);
}
