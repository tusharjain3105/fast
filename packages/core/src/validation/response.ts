// Response schemas (PRD-145 FR2): what a handler returns is sent as the schema's output,
// reduced to the fields the schema declares, so a column the schema does not name (a
// passwordHash) never leaves the server, whichever validator the app uses.

import { GENERIC_ERROR_MESSAGE } from "../server/hidden-error";
import { checkStandard, type StandardSchemaV1 } from "../socket/standard-schema";
import { isUndescribedField, jsonSchemaOf, pickDeclared } from "./declared-fields";
import type { ValidationIssue } from "./error";

/** What a handler's return value failing its response schema throws. */
export interface ResponseValidationError extends Error {
  readonly name: "ResponseValidationError";
  /** Where the response is wrong, with paths relative to the response. */
  readonly issues: readonly ValidationIssue[];
  /** The handler's value, reduced to the declared fields; throws when they cannot be told. */
  readonly declared: () => unknown;
}

export function isResponseValidationError(value: unknown): value is ResponseValidationError {
  return value instanceof Error && Object.is(value.name, "ResponseValidationError");
}

// Who ran the check that failed: the route() handler, or one rpc endpoint invocation.
// The invoker answering the request compares it with what it invoked, so a failure from a
// nested call (a route() handler or an rpc awaited on the server) is a plain error there,
// and a caller never answers with another function's declared fields.
const CHECKED_BY = Symbol.for("fast.response.checkedBy");

/** Records `owner` as the one whose response check `error` failed, then returns it. */
export function ownResponseFailure(error: unknown, owner: object): unknown {
  if (isResponseValidationError(error)) {
    Object.defineProperty(error, CHECKED_BY, { value: owner, enumerable: false });
  }
  return error;
}

/**
 * A response failure to answer with declared fields: one from the check of `owner`, the
 * handler or invocation answering this request, not from anything it called.
 */
export function isOwnResponseFailure(
  value: unknown,
  owner: object | undefined,
): value is ResponseValidationError {
  if (owner === undefined || !isResponseValidationError(value)) return false;
  return Object.is((value as unknown as Record<symbol, unknown>)[CHECKED_BY], owner);
}

function describeIssues(issues: readonly ValidationIssue[]): string {
  return issues
    .map((issue) =>
      issue.path.length === 0 ? issue.message : `${issue.path.join(".")}: ${issue.message}`,
    )
    .join("; ");
}

function declaredFields(schema: StandardSchemaV1, value: unknown): unknown {
  const described = jsonSchemaOf(schema);
  if (described === undefined) {
    const failure = new Error(
      `the ${schema["~standard"].vendor} schema has no Standard JSON Schema, ` +
        "so its fields cannot be told",
    );
    failure.name = "UndescribedFieldError";
    throw failure;
  }
  return pickDeclared(described, value, { trusted: false });
}

/**
 * The value to send for `value` under a response schema: the validator's output with
 * every field the schema does not declare removed, or a `ResponseValidationError`
 * thrown when it fails. Zod and Valibot drop undeclared fields themselves; ArkType keeps
 * them, so the output is reduced again from the schema's JSON Schema where there is one.
 */
export async function checkResponse(schema: StandardSchemaV1, value: unknown): Promise<unknown> {
  const check = await checkStandard(schema, value);
  if (check.ok) {
    const described = jsonSchemaOf(schema);
    return described === undefined
      ? check.value
      : pickDeclared(described, check.value, { trusted: true });
  }
  const failure = new Error(`Response failed its schema: ${describeIssues(check.issues)}`);
  failure.name = "ResponseValidationError";
  throw Object.assign(failure, {
    issues: check.issues,
    declared: () => declaredFields(schema, value),
  });
}

/**
 * What to send for a failed response when errors are hidden (`fast start`): the
 * declared fields, or `sent: false` when the schema cannot describe them and the
 * answer must be the generic 500. `logged` is what the server log gets.
 */
export function settleHiddenFailure(
  failure: ResponseValidationError,
): { sent: true; value: unknown; logged: Error } | { sent: false; logged: Error } {
  try {
    const value = failure.declared() ?? null;
    return {
      sent: true,
      value,
      logged: logEntry(`${failure.message}. Sent only the fields the schema declares.`),
    };
  } catch (error) {
    const why = isUndescribedField(error) ? error.message : String(error);
    return { sent: false, logged: logEntry(`${failure.message}. Answered 500: ${why}.`) };
  }
}

/**
 * The answer to a failed route response when errors are hidden: the declared fields
 * with a 200, or the generic 500 naming `requestId`.
 */
export function hiddenResponseFailure(
  failure: ResponseValidationError,
  requestId: string,
): { response: Response; logged: Error } {
  const settled = settleHiddenFailure(failure);
  const response = settled.sent
    ? Response.json(settled.value, { status: 200 })
    : Response.json({ error: GENERIC_ERROR_MESSAGE, requestId }, { status: 500 });
  return { response, logged: settled.logged };
}

// The stack would point into Fast, not the handler, so the log gets the message alone.
function logEntry(message: string): Error {
  const entry = new Error(message);
  entry.name = "ResponseValidationError";
  entry.stack = `${entry.name}: ${message}`;
  return entry;
}
