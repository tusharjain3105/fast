import { CSRF_FIELD } from "../../core/src/server/csrf";
import { checkJson, isJsonType, parseJsonBody } from "../../core/src/validation/body-guard";
import { validationProblem } from "../../core/src/validation/error";

// PRD-153: `ctx.body` reads the request body once, and the request still reads it again for
// the handler (`text()`, `formData()`, `body`). A `clone()` tees the stream, which cost the
// JSON post route most of its time; the bytes are kept instead, and a request is rebuilt
// from them only when the handler reads the body itself.

// Every member of Request that reads or exposes the body.
const BODY_METHODS = ["arrayBuffer", "blob", "bytes", "clone", "formData", "json", "text"] as const;
const BODY_GETTERS = ["body", "bodyUsed"] as const;

interface Kept {
  bytes: Uint8Array<ArrayBuffer>;
  replay: Request | undefined;
}

const kept = new WeakMap<Request, Kept>();
const DECODER = new TextDecoder();

function replayOf(request: Request): Request {
  const entry = kept.get(request);
  if (entry === undefined) throw new TypeError("The request's body was not kept.");
  entry.replay ??= new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: entry.bytes,
  });
  return entry.replay;
}

// Request.prototype with its body members read from the kept bytes; the rest (url, headers,
// method, signal) stay the native request's own.
const REPLAYING: Request = Object.create(Request.prototype);
for (const name of BODY_METHODS) {
  Object.defineProperty(REPLAYING, name, {
    value(this: Request, ...args: unknown[]): unknown {
      const replay = replayOf(this) as unknown as Record<string, (...rest: unknown[]) => unknown>;
      return replay[name]?.(...args);
    },
  });
}
for (const name of BODY_GETTERS) {
  Object.defineProperty(REPLAYING, name, {
    get(this: Request): unknown {
      return Reflect.get(replayOf(this), name);
    },
  });
}

/** The request body's bytes, read once and kept, so `request` can read them again. */
function keepBytes(request: Request): Promise<Uint8Array<ArrayBuffer>> {
  // A promise chain rather than an async function: one less frame to resolve per post.
  return request.bytes().then((bytes) => {
    kept.set(request, { bytes, replay: undefined });
    Object.setPrototypeOf(request, REPLAYING);
    return bytes;
  });
}

/**
 * The request body as text, read once. Afterwards `request` reads the same bytes again from
 * the start, as a clone read beside it would have left it. Throws as `text()` throws.
 */
export async function readBodyOnce(request: Request): Promise<string> {
  return DECODER.decode(await keepBytes(request));
}

const FORM_TYPES = new Set(["application/x-www-form-urlencoded", "multipart/form-data"]);

// A form as route() hands it to a schema: no prototype, a repeated name as an array, a file
// as a File, and no CSRF field, which Fast checked before the handler.
function formObject(fields: FormData): Record<string, unknown> {
  const form = Object.create(null) as Record<string, unknown>;
  for (const [key, value] of fields) {
    if (Object.is(key, CSRF_FIELD)) continue;
    const seen = form[key];
    if (seen === undefined) form[key] = value;
    else if (Array.isArray(seen)) seen.push(value);
    else form[key] = [seen, value];
  }
  return form;
}

type BodyRead = { body: unknown } | { refused: Response };

function guarded(value: unknown): BodyRead {
  const issue = checkJson(value);
  if (issue === undefined) return { body: value };
  return { refused: validationProblem(400, [{ ...issue, path: ["body", ...issue.path] }]) };
}

/**
 * `ctx.body` by Content-Type (PRD-88 FR4): JSON and forms as objects, `text/*` as a string,
 * anything else undefined. The bytes are read once and kept, so the handler can still read
 * the request itself; a form is parsed from them once, never decoded as text. A body the
 * guard refuses (PRD-145 FR4) is a 400; a malformed one stays undefined, as before.
 */
export function parseRequestBody(req: Request): Promise<BodyRead> {
  if (req.body === null) return Promise.resolve({ body: undefined });
  const type = req.headers.get("content-type");
  const essence = type === null ? "" : (type.split(";")[0]?.trim().toLowerCase() ?? "");
  const json = isJsonType(type);
  const form = FORM_TYPES.has(essence);
  if (!json && !form && !essence.startsWith("text/")) return Promise.resolve({ body: undefined });
  let reading: Promise<Uint8Array<ArrayBuffer>>;
  try {
    reading = keepBytes(req);
  } catch {
    return Promise.resolve({ body: undefined });
  }
  // One step after the read for JSON and text (PRD-153); a form parses on a second.
  return reading.then(
    (bytes) => (form ? formBody(bytes, type) : textBody(bytes, json)),
    () => ({ body: undefined }),
  );
}

async function formBody(bytes: Uint8Array<ArrayBuffer>, type: string | null): Promise<BodyRead> {
  let fields: FormData;
  try {
    fields = await new Response(bytes, { headers: { "content-type": type ?? "" } }).formData();
  } catch {
    return { body: undefined };
  }
  return guarded(formObject(fields));
}

function textBody(bytes: Uint8Array<ArrayBuffer>, json: boolean): BodyRead {
  const text = DECODER.decode(bytes);
  if (!json) return guarded(text);
  const read = parseJsonBody(text);
  if (read.ok) return { body: read.value };
  if (read.malformed) return { body: undefined };
  return {
    refused: validationProblem(400, [{ ...read.issue, path: ["body", ...read.issue.path] }]),
  };
}
