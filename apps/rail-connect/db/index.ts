import { join } from "node:path";

import { column, createDb, table } from "@fast/core/server";

// The tables Fast Studio's Database panel and `fast db:*` read. Schema changes go through
// db/migrations; this mirrors them for Studio and the typed shape.
const db = createDb({
  url: process.env.RAIL_DB ?? join(import.meta.dir, "app.db"),
  schema: {
    stations: table("stations", {
      code: column.text().primaryKey(),
      name: column.text().notNull(),
      state: column.text(),
      zone: column.text(),
      lat: column.real().notNull(),
      lng: column.real().notNull(),
      train_count: column.integer().notNull().default(0),
    }),
    trains: table("trains", {
      number: column.text().primaryKey(),
      name: column.text().notNull(),
      type: column.text().notNull(),
      zone: column.text(),
      from_code: column.text().notNull(),
      to_code: column.text().notNull(),
      distance_km: column.integer().notNull(),
      runs_on: column.integer().notNull().default(127),
      class_flags: column.text().notNull(),
      return_train: column.text(),
    }),
    train_stops: table("train_stops", {
      train: column.text().notNull(),
      seq: column.integer().notNull(),
      station: column.text().notNull(),
      arr_min: column.integer(),
      dep_min: column.integer(),
      day_offset: column.integer().notNull(),
      dep_day_offset: column.integer().notNull(),
      distance_km: column.integer().notNull(),
    }),
    station_neighbours: table("station_neighbours", {
      a: column.text().notNull(),
      b: column.text().notNull(),
      km: column.real().notNull(),
    }),
    users: table("users", {
      id: column.integer().primaryKey().autoIncrement(),
      mobile: column.text().notNull().unique(),
      email: column.text().unique(),
      name: column.text().notNull(),
      password_hash: column.text().notNull(),
      role: column.text().notNull().default("passenger"),
      zone: column.text(),
      created_at: column.text().notNull(),
      sessions_valid_after: column.integer().notNull().default(0),
    }),
    sign_in_events: table("sign_in_events", {
      identifier: column.text().notNull(),
      kind: column.text().notNull(),
      at: column.integer().notNull(),
      pending: column.integer().notNull().default(0),
    }),
    outbox: table("outbox", {
      id: column.integer().primaryKey().autoIncrement(),
      channel: column.text().notNull(),
      recipient: column.text().notNull(),
      subject: column.text(),
      body: column.text().notNull(),
      key: column.text().notNull().unique(),
      created_at: column.integer().notNull(),
    }),
    runs: table("runs", {
      id: column.integer().primaryKey().autoIncrement(),
      train: column.text().notNull(),
      date: column.text().notNull(),
      status: column.text().notNull().default("scheduled"),
      segments: column.integer().notNull(),
      departs_at: column.integer().notNull(),
      charts_at: column.integer().notNull(),
    }),
    berths: table("berths", {
      run: column.integer().notNull(),
      coach: column.text().notNull(),
      berth_no: column.integer().notNull(),
      half: column.integer().notNull().default(0),
      cls: column.text().notNull(),
      berth_type: column.text().notNull(),
      quota: column.text().notNull(),
      occupied: column.blob().notNull(),
    }),
    allocations: table("allocations", {
      id: column.integer().primaryKey().autoIncrement(),
      run: column.integer().notNull(),
      holder: column.text().notNull(),
      kind: column.text().notNull(),
      cls: column.text().notNull(),
      quota: column.text().notNull(),
      coach: column.text(),
      berth_no: column.integer(),
      half: column.integer(),
      from_seq: column.integer().notNull(),
      to_seq: column.integer().notNull(),
    }),
  },
});

// Readers never wait on the single writer (booking transactions in M2).
db._db.exec("PRAGMA journal_mode = WAL");

export default db;
