import type { Ctx } from "./raw.$types";

// PRD-88 FR4: POST never reads body, so the request reaches it unread and it reads the
// form itself.
export async function POST({ request }: Ctx): Promise<{ title: string | null }> {
  const form = await request.formData();
  const title = form.get("title");
  return { title: typeof title === "string" ? title : null };
}
