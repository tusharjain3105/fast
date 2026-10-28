import { error } from "@fast/core/server";

import { INVALID_BODY, isEchoBody } from "../../shared/batteries.ts";
import type { EchoBody } from "../../shared/batteries.ts";

export function POST({ body }: { body: unknown }): EchoBody {
  if (!isEchoBody(body)) throw error(400, INVALID_BODY.error);
  return body;
}
