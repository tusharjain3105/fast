// "Was this you?" after a sign-in from a device the account had not used. Started by the
// login flow's `done`. The email's approve link shows the device and time with "Yes, it was
// me" and "No, secure my account"; No locks the account and signs out every session.
import { flow } from "@fast/core/flow";
import { z } from "zod";

import { secureAccount } from "../lib/accounts.server";
import { send } from "../lib/mail";

type Ask = { to: string; device: string; link: string };

export const newDeviceCheck = flow("new-device", {
  data: z.object({
    checkId: z.string(),
    userId: z.number(),
    email: z.string(),
    device: z.string(),
  }),
  per: ({ checkId }: { checkId: string }) => checkId,
  page: "/",
  initial: "asking",
  effects: {
    ask: ({ to, device, link }: Ask, { key }) =>
      send(
        {
          to,
          subject: "New sign-in to your blog account",
          text:
            `Your account was just signed in from ${device}.\n\n` +
            `Was this you? Answer here (the link works for 7 days):\n${link}\n\n` +
            "If it was not you, choose No: we lock the account and sign out every session.",
        },
        { key },
      ),
  },
  states: {
    asking: {
      enter: ({ data, effect, link }) =>
        effect("ask", {
          to: data.email,
          device: data.device,
          link: link("answer", { otherDevice: "approve", expires: "7d" }),
        }),
      after: { "7d": "unanswered" },
      on: {
        answer: {
          input: z.object({ approved: z.boolean() }),
          handle: ({ input, data, to }) => {
            if (input.approved) return to("kept");
            secureAccount(data.userId);
            return to("secured");
          },
        },
      },
    },
    kept: { final: true },
    secured: { final: true },
    unanswered: { final: true },
  },
});
