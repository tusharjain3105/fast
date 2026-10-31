import type { Database } from "bun:sqlite";

import { fetchDatameet } from "./import/fetch";
import { loadNetwork } from "./import/load";

// Demo accounts, all with the password "password123". Sign in by mobile number.
const DEMO_USERS = [
  { mobile: "+919000000001", name: "Admin", role: "admin", zone: null },
  { mobile: "+919000000002", name: "WR Operator", role: "operator", zone: "WR" },
  { mobile: "+919000000003", name: "NR Operator", role: "operator", zone: "NR" },
  { mobile: "+919000000010", name: "Asha Verma", role: "passenger", zone: null },
  { mobile: "+919000000011", name: "Ravi Iyer", role: "passenger", zone: null },
  { mobile: "+919000000012", name: "Meera Shah", role: "passenger", zone: null },
] as const;

// Run with: fast db:seed. Downloads datameet once into db/import/.cache.
export default async function seed(db: Database): Promise<void> {
  const report = await loadNetwork(db, await fetchDatameet());
  console.log(
    `rail network: ${report.stations} stations (${report.stationsSkipped} skipped), ` +
      `${report.trains} trains (${report.trainsSkipped} not reservable; dropped: ` +
      `${report.trainsDropped.untimed} untimed, ${report.trainsDropped.unknownEndpoint} unknown endpoint, ` +
      `${report.trainsDropped.tooFewHalts} too few halts), ${report.stops} stops, ${report.neighbours} transfer pairs`,
  );

  const hash = await Bun.password.hash("password123");
  const insert = db.prepare(
    `INSERT INTO users (mobile, name, password_hash, role, zone, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (mobile) DO NOTHING`,
  );
  for (const user of DEMO_USERS) {
    insert.run(user.mobile, user.name, hash, user.role, user.zone, new Date().toISOString());
  }
  console.log(`demo accounts: ${DEMO_USERS.length} (password "password123")`);
}
