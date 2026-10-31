import { rpc } from "@fast/core/server";
import { z } from "zod";

import { currentUser } from "./auth/session.server";

const Me = z
  .object({ name: z.string(), role: z.enum(["passenger", "operator", "admin"]) })
  .nullable();

// The header asks after hydration, so cached pages carry no per-user markup.
export const whoAmI = rpc(
  async () => {
    const user = currentUser();
    return user === null ? null : { name: user.name, role: user.role };
  },
  { response: Me },
);
