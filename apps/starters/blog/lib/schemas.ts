// The shapes the API accepts and returns. Each route checks its input against these
// before the handler runs, and the account schema decides which user fields leave the
// server: a row read with every column still sends only `email`.
import { z } from "zod";

// Normalised here, so every handler compares the same form of an address.
export const Email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address."));

export const SignUp = z.object({
  email: Email,
  password: z.string().min(6, "A password needs 6 or more characters.").max(200),
});

// No length rule: a sign-in names no password policy, it only fails to match.
export const SignIn = z.object({
  email: Email,
  password: z.string().min(1, "Enter your password.").max(200),
});

export const SlugParams = z.object({ slug: z.string().min(1).max(120) });

export const PublicUser = z.object({ email: z.string() });
