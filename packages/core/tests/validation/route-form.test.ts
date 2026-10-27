import { afterEach, describe, expect, it } from "bun:test";

import { type } from "arktype";
import * as v from "valibot";
import { z } from "zod";

import type { RouteHandlerContext } from "../../src/router/routes";
import type { StandardSchemaV1 } from "../../src/socket/standard-schema";
import { configureJsonGuard } from "../../src/validation/body-guard";
import { route } from "../../src/validation/route";

// PRD-145 follow-up (user decision 7a): route() body schemas also take form and text
// bodies. Urlencoded and multipart parse to a null-prototype object, text/plain to a string.

// As the CLI hands a non-JSON body over: ctx.body undefined, the request still unread.
function contextFor(
  body: BodyInit | null,
  headers: Record<string, string> = {},
): RouteHandlerContext {
  const url = "http://localhost/api/riffs";
  const request = new Request(url, { method: "POST", headers, body });
  return { request, url: new URL(url), params: {}, query: {}, body: undefined, locals: {} };
}

function urlencoded(text: string): RouteHandlerContext {
  return contextFor(text, { "content-type": "application/x-www-form-urlencoded" });
}

function multipart(form: FormData): RouteHandlerContext {
  return contextFor(form);
}

function plainText(text: string): RouteHandlerContext {
  return contextFor(text, { "content-type": "text/plain;charset=UTF-8" });
}

// What the schema receives, untouched by any library.
function capture(): { schema: StandardSchemaV1; seen: () => unknown } {
  let input: unknown;
  return {
    schema: {
      "~standard": {
        version: 1,
        vendor: "test",
        validate(value) {
          input = value;
          return { value };
        },
      },
    },
    seen: () => input,
  };
}

async function problem(
  result: unknown,
): Promise<{ status: number; body: { title: string; issues: Array<{ path: unknown[] }> } }> {
  expect(result).toBeInstanceOf(Response);
  const response = result as Response;
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  return {
    status: response.status,
    body: (await response.json()) as { title: string; issues: Array<{ path: unknown[] }> },
  };
}

const FORM_SCHEMAS: ReadonlyArray<readonly [string, StandardSchemaV1]> = [
  [
    "Zod 4",
    z.object({
      title: z.string().trim().min(1),
      bpm: z.coerce.number().int(),
      tag: z.array(z.string()),
      public: z.coerce.boolean().optional(),
    }),
  ],
  [
    "Valibot",
    v.object({
      title: v.pipe(v.string(), v.minLength(1)),
      bpm: v.pipe(v.string(), v.toNumber()),
      tag: v.array(v.string()),
      public: v.optional(v.string()),
    }),
  ],
  [
    "ArkType",
    type({
      title: "string > 0",
      bpm: "string.numeric.parse",
      tag: "string[]",
      "public?": "string",
    }),
  ],
];

// ---------------------------------------------------------------------------
// Form bodies: urlencoded and multipart
// ---------------------------------------------------------------------------

describe("route(): urlencoded and multipart bodies", () => {
  for (const [name, schema] of FORM_SCHEMAS) {
    it(`${name}: a urlencoded form reaches the handler as the schema's output`, async () => {
      let seen: unknown;
      const POST = route({ body: schema }, ({ body }) => {
        seen = body;
        return { ok: true };
      });
      const result = await POST(urlencoded("title=Riff&bpm=120&tag=a&tag=b"));
      expect(result).toEqual({ ok: true });
      expect(seen).toMatchObject({ title: "Riff", bpm: 120, tag: ["a", "b"] });
    });

    it(`${name}: a multipart form with a file and repeated keys`, async () => {
      const capturing = capture();
      const POST = route({ body: capturing.schema }, () => null);
      const form = new FormData();
      form.append("title", "Riff");
      form.append("tag", "a");
      form.append("tag", "b");
      form.append("audio", new File(["RIFF"], "riff.wav", { type: "audio/wav" }));
      await POST(multipart(form));
      const body = capturing.seen() as Record<string, unknown>;
      expect(body.title).toBe("Riff");
      expect(body.tag).toEqual(["a", "b"]);
      expect(body.audio).toBeInstanceOf(File);
      expect(await (body.audio as File).text()).toBe("RIFF");

      // And through the library itself.
      let out: unknown;
      const real = route({ body: schema }, ({ body: parsed }) => {
        out = parsed;
        return null;
      });
      form.append("bpm", "96");
      await real(multipart(form));
      expect(out).toMatchObject({ title: "Riff", bpm: 96, tag: ["a", "b"] });
    });

    it(`${name}: a form that fails answers 422 with paths from body`, async () => {
      let ran = false;
      const POST = route({ body: schema }, () => {
        ran = true;
        return null;
      });
      const answer = await problem(await POST(urlencoded("title=&bpm=120&tag=a")));
      expect(ran).toBe(false);
      expect(answer.status).toBe(422);
      expect(answer.body.title).toBe("Invalid input");
      expect(answer.body.issues.map((issue) => issue.path)).toContainEqual(["body", "title"]);
    });
  }

  it("a single key stays a single value; the object has no prototype", async () => {
    const capturing = capture();
    const POST = route({ body: capturing.schema }, () => null);
    await POST(urlencoded("title=Riff&tag=a"));
    const body = capturing.seen() as Record<string, unknown>;
    expect(Object.getPrototypeOf(body)).toBeNull();
    expect({ ...body }).toEqual({ title: "Riff", tag: "a" });
  });

  it("an unchecked checkbox is absent; z.coerce.boolean() and .optional() read it", async () => {
    let seen: unknown;
    const POST = route(
      { body: z.object({ title: z.string(), public: z.coerce.boolean().optional() }) },
      ({ body }) => {
        seen = body;
        return null;
      },
    );
    await POST(urlencoded("title=Riff"));
    expect(seen).toEqual({ title: "Riff" });
    await POST(urlencoded("title=Riff&public=on"));
    expect(seen).toEqual({ title: "Riff", public: true });
  });

  it("an empty file part (no file chosen) is absent, as an unchecked checkbox is", async () => {
    const boundary = "----fast";
    const part = (headers: string, value: string): string =>
      `--${boundary}\r\nContent-Disposition: form-data; ${headers}\r\n\r\n${value}\r\n`;
    // As a browser sends an <input type="file"> with nothing selected.
    const body =
      part(`name="title"`, "Riff") +
      `--${boundary}\r\nContent-Disposition: form-data; name="audio"; filename=""\r\n` +
      `Content-Type: application/octet-stream\r\n\r\n\r\n` +
      `--${boundary}--\r\n`;
    let seen: unknown;
    const POST = route(
      { body: z.object({ title: z.string(), audio: z.instanceof(File).optional() }) },
      ({ body: parsed }) => {
        seen = parsed;
        return null;
      },
    );
    await POST(contextFor(body, { "content-type": `multipart/form-data; boundary=${boundary}` }));
    expect(seen).toEqual({ title: "Riff" });

    // A chosen file that happens to be empty keeps its name and stays.
    const form = new FormData();
    form.append("title", "Riff");
    form.append("audio", new File([], "empty.wav"));
    await POST(multipart(form));
    expect((seen as { audio?: File }).audio?.name).toBe("empty.wav");
  });

  it("a bare z.coerce.boolean() reads a ticked box as true and an absent one as false", async () => {
    let seen: unknown;
    const POST = route({ body: z.object({ public: z.coerce.boolean() }) }, ({ body }) => {
      seen = body;
      return null;
    });
    await POST(urlencoded("public=on"));
    expect(seen).toEqual({ public: true });
    await POST(urlencoded(""));
    expect(seen).toEqual({ public: false });
  });

  it('a blank number field is "": z.coerce.number() makes it 0, .min(1) on the string refuses it', async () => {
    let seen: unknown;
    const coerced = route({ body: z.object({ bpm: z.coerce.number() }) }, ({ body }) => {
      seen = body;
      return null;
    });
    await coerced(urlencoded("bpm="));
    expect(seen).toEqual({ bpm: 0 });

    const strict = route(
      { body: z.object({ bpm: z.string().min(1).pipe(z.coerce.number()) }) },
      () => null,
    );
    const answer = await problem(await strict(urlencoded("bpm=")));
    expect(answer.status).toBe(422);
    expect(answer.body.issues[0]?.path).toEqual(["body", "bpm"]);

    const blankIsAbsent = route(
      {
        body: z.object({
          bpm: z.preprocess((v) => (v === "" ? undefined : v), z.coerce.number().optional()),
        }),
      },
      ({ body }) => {
        seen = body;
        return null;
      },
    );
    await blankIsAbsent(urlencoded("bpm="));
    expect(seen).toEqual({ bpm: undefined });
  });

  it("a form with no fields is an empty object, not a missing body", async () => {
    const capturing = capture();
    const POST = route({ body: capturing.schema }, () => null);
    await POST(urlencoded(""));
    expect({ ...(capturing.seen() as object) }).toEqual({});
  });

  it("a multipart body that cannot be parsed answers 400 Unreadable input", async () => {
    const POST = route({ body: z.object({}) }, () => null);
    const ctx = contextFor("not multipart at all", {
      "content-type": "multipart/form-data; boundary=nope",
    });
    const answer = await problem(await POST(ctx));
    expect(answer.status).toBe(400);
    expect(answer.body.title).toBe("Unreadable input");
    expect(answer.body.issues[0]?.path).toEqual(["body"]);
  });

  it("the handler can still read the request itself", async () => {
    const POST = route({ body: z.object({ title: z.string() }) }, async ({ request }) => {
      const form = await request.formData();
      return { raw: form.get("title") };
    });
    expect(await POST(urlencoded("title=Riff"))).toEqual({ raw: "Riff" });
  });

  it("a form another host already parsed is read from ctx.body", async () => {
    const capturing = capture();
    const POST = route({ body: capturing.schema }, () => null);
    const ctx = urlencoded("title=Riff&_csrf=t");
    await ctx.request.text();
    await POST({ ...ctx, body: { title: "Riff", tag: ["a", "b"], _csrf: "t" } });
    const body = capturing.seen() as Record<string, unknown>;
    expect(Object.getPrototypeOf(body)).toBeNull();
    expect({ ...body }).toEqual({ title: "Riff", tag: ["a", "b"] });
  });
});

// ---------------------------------------------------------------------------
// The CSRF field
// ---------------------------------------------------------------------------

describe("route(): the CSRF field", () => {
  it("is stripped before the schema runs, urlencoded and multipart", async () => {
    const capturing = capture();
    const POST = route({ body: capturing.schema }, () => null);
    await POST(urlencoded("_csrf=token&title=Riff"));
    expect({ ...(capturing.seen() as object) }).toEqual({ title: "Riff" });

    const form = new FormData();
    form.append("_csrf", "token");
    form.append("title", "Riff");
    await POST(multipart(form));
    expect({ ...(capturing.seen() as object) }).toEqual({ title: "Riff" });
  });

  it("a strict schema that does not declare it still passes", async () => {
    const POST = route({ body: z.strictObject({ title: z.string() }) }, ({ body }) => body);
    expect(await POST(urlencoded("_csrf=token&title=Riff"))).toEqual({ title: "Riff" });
  });
});

// ---------------------------------------------------------------------------
// The body guard on a form
// ---------------------------------------------------------------------------

describe("route(): the body guard on a form", () => {
  afterEach(() => configureJsonGuard());

  for (const key of ["__proto__", "constructor", "prototype"]) {
    it(`a ${key} field is refused with 400 before the schema`, async () => {
      const capturing = capture();
      const POST = route({ body: capturing.schema }, () => null);
      const answer = await problem(await POST(urlencoded(`title=Riff&${key}=x`)));
      expect(answer.status).toBe(400);
      expect(answer.body.title).toBe("Unreadable input");
      expect(answer.body.issues[0]?.path).toEqual(["body", key]);
      expect(capturing.seen()).toBeUndefined();
    });
  }

  it("maxKeys counts the form's fields", async () => {
    configureJsonGuard({ maxKeys: 2 });
    const POST = route({ body: z.record(z.string(), z.unknown()) }, () => "ok");
    expect(await POST(urlencoded("a=1&b=2"))).toBe("ok");
    // The CSRF field is not the app's and does not count.
    expect(await POST(urlencoded("a=1&b=2&_csrf=t"))).toBe("ok");
    const answer = await problem(await POST(urlencoded("a=1&b=2&c=3")));
    expect(answer.status).toBe(400);
    expect(answer.body.issues[0]?.path).toEqual(["body"]);
  });

  it("maxStringLength holds for values, repeated values and names; files are not strings", async () => {
    configureJsonGuard({ maxStringLength: 4 });
    const POST = route({ body: z.record(z.string(), z.unknown()) }, () => "ok");
    expect(await POST(urlencoded("name=abcd"))).toBe("ok");
    expect((await problem(await POST(urlencoded("name=abcde")))).body.issues[0]?.path).toEqual([
      "body",
      "name",
    ]);
    expect((await problem(await POST(urlencoded("tag=a&tag=abcde")))).body.issues[0]?.path).toEqual(
      ["body", "tag", 1],
    );
    expect((await problem(await POST(urlencoded("toolong=a")))).status).toBe(400);

    const form = new FormData();
    form.append("f", new File(["a much longer file body"], "a.txt"));
    expect(await POST(multipart(form))).toBe("ok");
  });

  it("each limit switched off lets the form through; prototype keys never", async () => {
    configureJsonGuard({ maxKeys: false, maxStringLength: false });
    const POST = route({ body: z.record(z.string(), z.unknown()) }, () => "ok");
    const many = Array.from({ length: 1500 }, (_, index) => `k${index}=${"x".repeat(10)}`);
    expect(await POST(urlencoded(many.join("&")))).toBe("ok");
    expect((await problem(await POST(urlencoded("constructor=x")))).status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// text/plain
// ---------------------------------------------------------------------------

const TEXT_SCHEMAS: ReadonlyArray<readonly [string, StandardSchemaV1]> = [
  ["Zod 4", z.string().trim().min(1).max(20)],
  ["Valibot", v.pipe(v.string(), v.minLength(1), v.maxLength(20))],
  ["ArkType", type("0 < string <= 20")],
];

describe("route(): text/plain bodies", () => {
  for (const [name, schema] of TEXT_SCHEMAS) {
    it(`${name}: the string reaches the schema and the handler`, async () => {
      let seen: unknown;
      const POST = route({ body: schema }, ({ body }) => {
        seen = body;
        return null;
      });
      await POST(plainText("hello"));
      expect(seen).toBe("hello");
      const answer = await problem(await POST(plainText("x".repeat(30))));
      expect(answer.status).toBe(422);
      expect(answer.body.issues[0]?.path).toEqual(["body"]);
    });
  }

  it("a JSON-looking text body stays a string", async () => {
    const capturing = capture();
    const POST = route({ body: capturing.schema }, () => null);
    await POST(plainText("123"));
    expect(capturing.seen()).toBe("123");
  });

  it("an empty text body is undefined, so .optional() passes", async () => {
    const POST = route({ body: z.string().optional() }, ({ body }) => ({ got: body ?? null }));
    expect(await POST(plainText(""))).toEqual({ got: null });
  });

  it("maxStringLength holds for the text", async () => {
    configureJsonGuard({ maxStringLength: 4 });
    try {
      const POST = route({ body: z.string() }, () => "ok");
      expect(await POST(plainText("abcd"))).toBe("ok");
      const answer = await problem(await POST(plainText("abcde")));
      expect(answer.status).toBe(400);
      expect(answer.body.issues[0]?.path).toEqual(["body"]);
    } finally {
      configureJsonGuard();
    }
  });
});

// ---------------------------------------------------------------------------
// Other bodies
// ---------------------------------------------------------------------------

describe("route(): other content types", () => {
  it("a body with a type that is neither JSON, form nor text answers 400 naming the types", async () => {
    const POST = route({ body: z.unknown() }, () => null);
    const answer = await problem(
      await POST(contextFor("<riff/>", { "content-type": "application/xml" })),
    );
    expect(answer.status).toBe(400);
    expect(JSON.stringify(answer.body.issues)).toContain("application/x-www-form-urlencoded");
  });
});
