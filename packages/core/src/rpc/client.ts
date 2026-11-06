// The browser half of a server function call (PRD-47).
//
// This is what a wrapped export becomes in a client build. The function body
// never shipped; what shipped is an id and this caller.

import { problemIssues, validationError } from "../validation/error";
import { decode, encode } from "./codec";
import { RPC_PATH } from "./endpoint";
import { _nameRpc } from "./id";

/** The caller a client-build stub emits in place of a wrapped export. */
export function rpcClient(id: string): (...args: unknown[]) => Promise<unknown> {
  const call = async (...args: unknown[]): Promise<unknown> => {
    const response = await fetch(RPC_PATH, {
      method: "POST",
      // Deliberate, and matched by the server: a cross-origin form can post
      // form-encoded or text/plain without a CORS check, but not JSON.
      headers: { "content-type": "application/json" },
      // Each argument is encoded on its own, because the server decodes them
      // one at a time. Written as an arrow rather than passing encode directly,
      // since map would hand it the index as its second argument.
      body: JSON.stringify({ id, args: args.map((arg) => encode(arg)) }),
      credentials: "same-origin",
    });

    let body: { ok?: boolean; value?: unknown; error?: unknown };
    try {
      body = (await response.json()) as typeof body;
    } catch {
      // A proxy, an offline page, or an error page from something in front of
      // the server. Nothing useful to unwrap.
      throw new Error(`Server call failed (${response.status})`);
    }

    // Arguments that failed the function's schema (PRD-145), paths relative to them.
    const issues = problemIssues(body);
    if (issues !== undefined) throw validationError(issues);

    if (body.ok !== true) {
      throw new Error(typeof body.error === "string" ? body.error : "Server call failed");
    }
    return decode(body.value);
  };
  // A form() given this caller as its action names it in <Form>'s hidden input (PRD-49).
  _nameRpc(call, id);
  return call;
}
