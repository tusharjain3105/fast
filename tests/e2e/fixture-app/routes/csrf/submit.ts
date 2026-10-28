// PRD-145: a no-JavaScript form through a body schema. The CSRF field is stripped before
// the schema, so the strict object does not declare it.
import { route } from "@fast/core/server";
import { z } from "zod";

export const POST = route(
  { body: z.strictObject({ name: z.string().trim().min(1, "A name is required.").max(40) }) },
  ({ body }) => {
    const name = body.name.replace(/[<>&"]/g, "");
    return new Response(`<!doctype html><p id="saved">Saved ${name}</p>`, {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  },
);
