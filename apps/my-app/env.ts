import { defineEnv, string } from "@fast/core/env";

// The app's environment variables. `fast dev` and `fast start` check them before any page
// loads; import `env` from this file instead of reading process.env. `client` keys must
// start with PUBLIC_ and are inlined into the browser bundle; the rest stay on the server.
// After a change, run `bunx fast env example` to update .env.example.
export const env = defineEnv({
  server: {
    // The SQLite file db/index.ts opens. Unset: db/app.db.
    DATABASE_URL: string().optional(),
  },
  client: {
    // PUBLIC_API_URL: url().optional(),
  },
});
