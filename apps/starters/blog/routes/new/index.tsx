import { Form, form, routes } from "@fast/core";

import { createArticle } from "../../lib/articles.server";
import { Button } from "../_ui/button";
import { inputClass } from "../_ui/input";

export const title = "New article";
// Behind sign-in: not for search engines.
export const sitemap = false;

// Works with JavaScript off too: <Form> posts this page, the server runs the same
// validators and createArticle, and answers with the article or the drafts list.
const draft = form({
  fields: {
    title: { value: "", validate: (v: string) => (v.trim() ? null : "A title is required.") },
    body: { value: "", validate: (v: string) => (v.trim() ? null : "A body is required.") },
    // Set by the button pressed: Publish posts status=published.
    status: { value: "draft" as "draft" | "published" },
  },
  action: createArticle,
  redirect: (saved) =>
    saved.status === "published"
      ? routes.articles.slug.index({ slug: saved.slug })
      : routes.drafts.index,
});

export default function NewArticle() {
  return (
    <Form of={draft} className="space-y-4">
      <h1 className="text-3xl font-bold tracking-tight">Write an article</h1>

      <input bind:value={draft.title} placeholder="Title" className={inputClass} />
      <textarea
        bind:value={draft.body}
        className="flex min-h-40 w-full rounded-md border border-border bg-transparent px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
        placeholder="Write your article…"
        data-testid="body-input"
      />

      <p className="text-sm text-red-500" data-testid="error">
        {draft.title.error ??
          draft.body.error ??
          (draft.submitError instanceof Error ? draft.submitError.message : "")}
      </p>

      <div className="flex gap-3">
        <Button type="submit" name="status" value="published" data-testid="publish-btn">
          Publish
        </Button>
        <Button type="submit" name="status" value="draft" variant="outline" data-testid="draft-btn">
          Save draft
        </Button>
      </div>
    </Form>
  );
}
