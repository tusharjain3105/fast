// A unified route: this handler and page.tsx beside it share /tags. A document
// request renders the page; a fetch, a POST and anything else reach the handler.

const TAGS = ["fast", "bun", "signals"];

export function GET() {
  return { tags: TAGS };
}

export function POST({ body }: { body?: { tag?: unknown } }) {
  if (typeof body?.tag !== "string" || body.tag === "") {
    return new Response(JSON.stringify({ error: "A tag is required." }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  return new Response(JSON.stringify({ tag: body.tag }), {
    status: 201,
    headers: { "Content-Type": "application/json" },
  });
}
