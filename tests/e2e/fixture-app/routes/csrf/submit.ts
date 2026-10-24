export async function POST({ request }: { request: Request }): Promise<Response> {
  const form = await request.formData();
  const name = String(form.get("name") ?? "").replace(/[<>&"]/g, "");
  return new Response(`<!doctype html><p id="saved">Saved ${name}</p>`, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
