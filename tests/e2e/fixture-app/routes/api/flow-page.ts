import { wizard } from "../../flows/wizard.flow";

// Test-only: moves this browser's run on and sets its cookie, as PRD-150 task 2's
// event endpoint will.
export async function GET({ query }: { query: Record<string, string> }): Promise<Response> {
  const run = await wizard.start({}, { key: { visitor: crypto.randomUUID() } });
  await wizard.send({ id: run.id }, "begin", { name: query.name ?? "Ada" });
  return new Response(JSON.stringify({ id: run.id }), {
    headers: {
      "Content-Type": "application/json",
      "Set-Cookie": `fast-flow-wizard=${run.id}; Path=/; HttpOnly; SameSite=Lax`,
    },
  });
}
