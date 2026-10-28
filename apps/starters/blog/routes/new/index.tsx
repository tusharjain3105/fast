import { state } from "@fast/core";

import { Button } from "../_ui/button";
import { Input } from "../_ui/input";

export const title = "New article";

export default function NewArticle() {
  const title = state("");
  const body = state("");
  const author = state("");
  const error = state("");
  const submitting = state(false);

  async function submit(status: "draft" | "published"): Promise<void> {
    error.value = "";
    if (!title.value.trim() || !body.value.trim()) {
      error.value = "Title and body are required.";
      return;
    }
    submitting.value = true;
    const res = await fetch("/api/articles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: title.value,
        body: body.value,
        author: author.value,
        status,
      }),
    });
    submitting.value = false;
    if (!res.ok) {
      // A 422 from the route's schema lists one issue per bad field.
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        issues?: { message: string }[];
      };
      error.value =
        data.error ??
        data.issues?.map((issue) => issue.message).join(" ") ??
        "Failed to create article.";
      return;
    }
    const data = (await res.json()) as { slug: string; status: string };
    // Full navigation so the destination re-renders server-side with fresh data
    // (a module-level query on the target page would otherwise show stale results).
    window.location.href = status === "published" ? `/articles/${data.slug}` : "/drafts";
  }

  return (
    <div className="space-y-4">
      <h1 className="text-3xl font-bold tracking-tight">Write an article</h1>

      <Input
        value={title.value}
        placeholder="Title"
        onInput={(e: Event) => (title.value = (e.target as HTMLInputElement).value)}
      />
      <Input
        value={author.value}
        placeholder="Author (optional)"
        onInput={(e: Event) => (author.value = (e.target as HTMLInputElement).value)}
      />
      <textarea
        bind:value={body}
        className="flex min-h-40 w-full rounded-md border border-border bg-transparent px-3 py-2 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
        placeholder="Write your article…"
        data-testid="body-input"
      />

      <p className="text-sm text-red-500" data-testid="error">
        {error.value}
      </p>

      <div className="flex gap-3">
        <Button onClick={() => void submit("published")} data-testid="publish-btn">
          Publish
        </Button>
        <Button variant="outline" onClick={() => void submit("draft")} data-testid="draft-btn">
          Save draft
        </Button>
      </div>
    </div>
  );
}
