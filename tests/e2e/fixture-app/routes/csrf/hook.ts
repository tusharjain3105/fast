// A webhook: the sender has no CSRF token, so the route opts out.
import type { Route } from "@fast/core";

export const csrf: Route["csrf"] = false;

export async function POST({ request }: { request: Request }): Promise<Response> {
  const form = await request.formData();
  const event = String(form.get("name") ?? "").replace(/[<>&"]/g, "");
  return new Response(`<!doctype html><p id="hooked">Hooked ${event}</p>`, {
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}
