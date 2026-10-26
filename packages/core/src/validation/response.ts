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
 * The answer to a failed response when errors are hidden (`fast start`): the declared
 * fields with a 200, or the generic 500 naming `requestId` when the schema cannot
 * describe them. `logged` is what the server log gets under the same id.
 */
export function hiddenResponseFailure(
  failure: ResponseValidationError,
  requestId: string,
): { response: Response; logged: Error } {
  try {
    const declared = failure.declared();
    return {
      response: Response.json(declared ?? null, { status: 200 }),
      logged: logEntry(`${failure.message}. Sent only the fields the schema declares.`),
    };
  } catch (error) {
    const why = isUndescribedField(error) ? error.message : String(error);
    return {
      response: Response.json({ error: GENERIC_ERROR_MESSAGE, requestId }, { status: 500 }),
      logged: logEntry(`${failure.message}. Answered 500: ${why}.`),
    };
  }
}

// The stack would point into Fast, not the handler, so the log gets the message alone.
function logEntry(message: string): Error {
  const entry = new Error(message);
  entry.name = "ResponseValidationError";
  entry.stack = `${entry.name}: ${message}`;
  return entry;
}
