// Fixture API route — exercises the dev server's file-based route handler dispatch.
export function GET({ query }: { query: Record<string, string> }) {
  return { ok: true, method: "GET", query };
}

export function POST({ body }: { body?: { msg?: string } }) {
  return { ok: true, method: "POST", echo: body?.msg ?? null };
}
