// The shapes the API accepts and returns. Each route checks its input against these
// before the handler runs, and the account schema decides which user fields leave the
// server: a row read with every column still sends only `email`.
import { z } from "zod";

// Normalised here, so every handler compares the same form of an address.
export const Email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address."));

export const SlugParams = z.object({ slug: z.string().min(1).max(120) });

export const PublicUser = z.object({ email: z.string() });

export const ArticleStatus = z.enum(["published", "draft"]);

// The author comes from the session, never the body, so the schema does not declare one.
export const CreateArticle = z.object({
  title: z.string().trim().min(1, "A title is required.").max(200),
  body: z.string().trim().min(1, "A body is required.").max(100_000),
  status: ArticleStatus.default("draft"),
});
