import { signIn } from "../../../../domain/users";
import { db } from "../../../../lib/db";
import { errorResponse, json } from "../../../../lib/http";
import { session } from "../../../../lib/session";

interface Body {
  identifier?: string;
  password?: string;
}

export async function POST({ body }: { body?: Body }) {
  try {
    const user = await signIn(db, {
      identifier: body?.identifier ?? "",
      password: body?.password ?? "",
    });
    // One message for both a wrong password and an unknown handle, matching the
    // domain layer: the response must not reveal who has an account.
    if (user === null) return json({ error: "That handle or password is not right." }, 401);

    const response = json({ user });
    await session.set(response, { userId: user.id });
    return response;
  } catch (error) {
    return errorResponse(error);
  }
}
