import type { Ctx } from "@fast/core";

import { signup } from "../../flows/signup.flow";

// PRD-151: starts a signup run, so Studio's Flows panel has one to show.
export async function GET({ query }: Ctx): Promise<{ id: string; state: string }> {
  const run = await signup.start({ email: query.email ?? "ada@example.com" });
  if (query.submit === "1") await signup.send({ id: run.id }, "submit");
  const current = await signup.get({ id: run.id });
  return { id: run.id, state: current !== null && !current.erased ? current.state : run.state };
}
