import { flow } from "@fast/core/flow";
import z from "zod";

import authService from "../services/auth.service";

export const register = flow("register", {
  data: z.object({
    email: z.email().optional(),
  }),
  from: "page",
  initial: "onboarding",
  states: {
    onboarding: {
      on: {
        submit: {
          input: z.object({
            name: z.string(),
            email: z.email().toLowerCase(),
            password: z.string().min(8),
          }),
          async handle({ input, fail, to }) {
            const existingUser = await authService.getUser(input.email);
            console.log(existingUser);

            // Validate email
            if (existingUser?.status !== "pending") {
              return fail({ email: "User already exists" });
            }

            if (!existingUser) {
              // Onboard user
              await authService.onboardUser(input.name, input.email, input.password);
            } else {
            }

            return to("otp", {
              email: input.email,
            });
          },
        },
      },
    },
    otp: {
      on: {
        submit: {
          input: z.object({
            otp: z.string().length(6),
          }),
          async handle({ input: { otp }, data: { email }, to, fail }) {
            if (await authService.validateOtp(email!, otp)) {
              return to("done");
            }
            return fail({
              otp: "Invalid OTP",
            });
          },
        },
      },
    },
    done: {
      final: true,
    },
  },
});
