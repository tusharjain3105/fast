// Onboarding emails for a new account: a welcome now, a nudge after an hour, a follow-up
// after three days. Publishing a first article sends `finished`, which ends the run and
// cancels whatever is still scheduled (routes/api/articles/index.ts).
import { flow } from "@fast/core/flow";
import { z } from "zod";

import { send } from "../lib/mail";

type To = { to: string };

export const onboarding = flow.steps(
  "onboarding",
  {
    data: z.object({ userId: z.string(), email: z.string() }),
    per: "user",
    userKey: "userId",
    until: "finished",
    effects: {
      welcome: ({ to }: To, { key }) =>
        send(
          {
            to,
            subject: "Welcome to the blog",
            text: "Your account is ready. Write your first article at /new.",
          },
          { key },
        ),
      nudge: ({ to }: To, { key }) =>
        send(
          {
            to,
            subject: "Your first article is one click away",
            text: "Drafts are private until you publish them: start one at /new.",
          },
          { key },
        ),
      followUp: ({ to }: To, { key }) =>
        send(
          {
            to,
            subject: "Anything we can help with?",
            text: "You have not published yet. Reply to this email if something is in the way.",
          },
          { key },
        ),
    },
  },
  [
    ({ data, effect }) => effect("welcome", { to: data.email }),
    "1h",
    ({ data, effect }) => effect("nudge", { to: data.email }),
    "3d",
    ({ data, effect }) => effect("followUp", { to: data.email }),
  ],
);
