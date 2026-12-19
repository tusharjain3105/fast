import { flow } from "@fast/core/flow";
import z from "zod";

import authService from "../services/auth.service";

export const login = flow("login", {
  data: z.object({
    email: z.email().optional(),
  }),
  from: "page",
  initial: "welcome",
  states: {
    welcome: {
      on: {
        submit: {
          input: z.object({
            email: z.email(),
            password: z.string(),
          }),
          handle: async ({ input, to, fail }) => {
            if (!(await authService.doesUserExist(input.email))) {
              return fail({ email: "User does not exist" });
            }
            return to("done", { email: input.email });
          },
        },
      },
    },
    done: {
      final: true,
    },
  },
});
