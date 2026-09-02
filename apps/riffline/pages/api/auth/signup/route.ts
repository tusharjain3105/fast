import { signUp } from "../../../../domain/users";
import { db } from "../../../../lib/db";
import { errorResponse, json } from "../../../../lib/http";
import { session } from "../../../../lib/session";

interface Body {
  handle?: string;
  email?: string;
  displayName?: string;
  password?: string;
}

export async function POST({ body }: { body?: Body }) {
  try {
    const user = await signUp(db, {
      handle: body?.handle ?? "",
      email: body?.email ?? "",
      displayName: body?.displayName ?? "",
      password: body?.password ?? "",
    });
    const response = json({ user }, 201);
    await session.set(response, { userId: user.id });
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
