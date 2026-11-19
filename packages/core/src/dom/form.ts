// PRD-49: <Form of={f}>, a real <form> that posts without JavaScript.
//
// The markup is what a browser with no script needs: method="post" to this page, the
// action's id and the visitor's CSRF token as hidden inputs. With JavaScript the submit
// is intercepted and runs f.submit(), so the page never reloads.

import { isSSR } from "../reactivity/env";
import { _formServerHooks, FORM_ACTION_FIELD, formMetaOf } from "../reactivity/form-post";
import { rpcIdOf } from "../rpc/id";
import { h } from "./h";

// The CSRF field's name, written here rather than imported: server/csrf.ts is server code.
const CSRF_FIELD = "_csrf";

/** `<Form>`'s props: the form, and any attribute a `<form>` takes. */
export interface FormProps {
  of: unknown;
  children?: unknown;
  [attribute: string]: unknown;
}

function pageUrl(): string {
  if (isSSR || typeof location === "undefined") return _formServerHooks().pageUrl() ?? "";
  return location.pathname + location.search;
}

/** A `<form>` for a `form()`: posts to this page without JavaScript, calls submit() with it. */
export function Form(props: FormProps): Node {
  const { of: target, children, onSubmit: userSubmit, ...attributes } = props;
  const meta = formMetaOf(target);
  if (meta === undefined) {
    throw new Error("[fast] <Form of={...}> takes the result of form().");
  }
  const submit = (event: Event): void => {
    // The page's own handler first: preventing the default there takes over the submit.
    if (typeof userSubmit === "function") {
      (userSubmit as (event: Event) => void)(event);
      if (event.defaultPrevented) return;
    }
    event.preventDefault();
    // The clicked button's name=value is part of a native post: the same here.
    const submitter = (event as SubmitEvent).submitter as HTMLButtonElement | null | undefined;
    if (submitter?.name) meta.setField(submitter.name, submitter.value);
    void (target as { submit(): Promise<void> }).submit();
  };
  // Without an action there is nothing a post could call: a plain form, as written by hand.
  if (meta.action === undefined) {
    return h("form", { ...attributes, onSubmit: submit }, children as never);
  }
  const actionId = rpcIdOf(meta.action);
  if (actionId === undefined) {
    throw new Error(
      "[fast] form({ action }) takes a server function: an rpc() export of a .server.ts module.",
    );
  }
  if (isSSR) {
    // The server decodes and validates a post to this page against the form it showed.
    const pattern = _formServerHooks().pagePattern();
    if (pattern !== null) _formServerHooks().register(pattern, actionId, meta);
  }
  return h(
    "form",
    { method: "post", action: pageUrl(), ...attributes, onSubmit: submit },
    h("input", { type: "hidden", name: FORM_ACTION_FIELD, value: actionId }),
    // The browser never knows the token (its cookie is HttpOnly); with JavaScript the submit
    // goes over RPC, which needs none, and hydration keeps the server's value.
    h("input", { type: "hidden", name: CSRF_FIELD, value: _formServerHooks().token() ?? "" }),
    children as never,
  );
}
