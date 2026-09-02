import { activeReactionKinds } from "../../../domain/reactions";
import { db } from "../../../lib/db";
import { json } from "../../../lib/http";

/** The reaction palette, read from the registry so a new kind needs no deploy. */
export function GET() {
  return json({ kinds: activeReactionKinds(db) });
}
