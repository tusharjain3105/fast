import { error } from "@fast/core";
import { route } from "@fast/core/server";
import { z } from "zod";

import db from "../../../db";
import { devToolsEnabled } from "../../../server/dev";

// Development only: read the messages the app "sent". The e2e reads sign-in codes here.
export const GET = route(
  {
    query: z.object({ to: z.string().min(1).max(100) }),
    response: z.array(
      z.object({
        channel: z.string(),
        subject: z.string().nullable(),
        body: z.string(),
        createdAt: z.number(),
      }),
    ),
  },
  ({ query }) => {
    if (!devToolsEnabled()) throw error(404, "Not found");
    return db._db
      .query(
        "SELECT channel, subject, body, created_at AS createdAt FROM outbox WHERE recipient = ? ORDER BY id DESC LIMIT 10",
      )
      .all(query.to) as {
      channel: string;
      subject: string | null;
      body: string;
      createdAt: number;
    }[];
  },
);
