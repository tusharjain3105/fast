import type { Database } from "bun:sqlite";

import dbInstance from "../db";

/**
 * The one connection the app uses.
 *
 * `db/index.ts` runs migrations on import, so anything importing this gets a
 * ready database. Tests build their own in-memory database instead and pass it
 * in, which is why every domain function takes a Database rather than reaching
 * for this module.
 */
export const db: Database = dbInstance._db;
