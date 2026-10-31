import { error } from "@fast/core";
import { route } from "@fast/core/server";
import { z } from "zod";

import db from "../../../db";
import { devToolsEnabled } from "../../../server/dev";
import { ensureRun } from "../../../server/domain/inventory.server";
import { emptyMask, occupy } from "../../../server/domain/segments";

// Development only: fills a run's class so a test can reach RAC and the waitlist. Every place
// of the class, RAC halves included, is taken end to end except `leave` general-quota places.
export const POST = route(
  {
    body: z.object({
      train: z.string(),
      date: z.string(),
      cls: z.enum(["1A", "2A", "3A", "3E", "SL", "CC", "EC", "2S"]),
      leave: z.number().int().min(0).max(50),
      /** Leave every place free on one side of a middle halt: only a split gets through. */
      split: z.boolean().default(false),
    }),
    response: z.object({ run: z.number() }),
  },
  ({ body }) => {
    if (!devToolsEnabled()) throw error(404, "Not found");
    const database = db._db;
    const run = ensureRun(database, body.train, body.date);
    const full = occupy(emptyMask(run.segments), 0, run.segments);
    database.run("UPDATE berths SET occupied = ? WHERE run = ? AND cls = ?", [
      full,
      run.id,
      body.cls,
    ]);
    if (body.split) {
      const middle = Math.floor(run.segments / 2);
      const places = database
        .query(
          "SELECT coach, berth_no AS berthNo FROM berths WHERE run = ? AND cls = ? AND half = 0 ORDER BY coach, berth_no",
        )
        .all(run.id, body.cls) as { coach: string; berthNo: number }[];
      places.forEach((place, index) => {
        const mask =
          index % 2 === 0
            ? occupy(emptyMask(run.segments), 0, middle)
            : occupy(emptyMask(run.segments), middle, run.segments);
        database.run(
          "UPDATE berths SET occupied = ? WHERE run = ? AND coach = ? AND berth_no = ? AND half = 0",
          [mask, run.id, place.coach, place.berthNo],
        );
      });
    }
    const left = database
      .query(
        "SELECT coach, berth_no AS berthNo FROM berths WHERE run = ? AND cls = ? AND quota = 'GN' ORDER BY coach, berth_no LIMIT ?",
      )
      .all(run.id, body.cls, body.leave) as { coach: string; berthNo: number }[];
    for (const place of left) {
      database.run(
        "UPDATE berths SET occupied = ? WHERE run = ? AND coach = ? AND berth_no = ? AND half = 0",
        [emptyMask(run.segments), run.id, place.coach, place.berthNo],
      );
    }
    return { run: run.id };
  },
);
