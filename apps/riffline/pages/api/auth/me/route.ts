import { permissionsFor } from "../../../../domain/rbac";
import { currentUser } from "../../../../lib/auth";
import { json } from "../../../../lib/http";

export async function GET({ request }: { request: Request }) {
  const user = await currentUser(request);
  if (user === null) return json({ user: null, permissions: [...permissionsFor("guest")] });
  // The client uses this to decide which controls to render. It is a convenience,
  // not the enforcement point: every route re-checks server-side.
  return json({
    user,
    permissions:
      user.bannedAt === null ? [...permissionsFor(user.role)] : ["riff:read", "profile:read"],
  });
}
