import { defineEnv, string } from "@fast/core/env";

// The blog's environment variables, checked by `fast dev` and `fast start` before any page
// loads. After a change, run `bunx fast env example` to update .env.example.
export const env = defineEnv({
  server: {
    // The SQLite file db/index.ts opens. Unset: db/app.db.
    DATABASE_URL: string().optional(),
    // Signs sessions and sign-in codes. May stay empty in development; in production it must
    // be a random value of 32+ characters (openssl rand -base64 48), or the app refuses to run.
    SESSION_SECRET: string().optional(),
    // How lib/mail.ts sends email: "outbox" prints it and saves it in .fast/outbox, "none"
    // sends nothing. Unset: outbox in development, none in production.
    MAIL_TRANSPORT: string().optional(),
    // Where the outbox transport writes. Unset: .fast/outbox.
    MAIL_OUTBOX: string().optional(),
  },
});
