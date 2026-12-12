import { createAuth, emailPassword } from "@fast/auth";

import db from "../db";

let instance: ReturnType<typeof createAuth> | undefined;

export function getAuth() {
  return (instance ??= createAuth({
    basePath: "/api/auth",
    db,
    providers: [emailPassword()],
    session: { adapter: "cookie", secret: Bun.env.SESSION_SECRET ?? "" },
  }));
}
