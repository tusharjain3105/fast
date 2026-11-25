// PRD-164: an imported .md file renders on first paint and hydrates with the page.
import { state } from "@fast/core";

import Post, { headings, meta } from "../../content/markdown-post.md";

export default function MarkdownPage() {
  const count = state(0);
  return (
    <section data-testid="markdown-page">
      <p data-testid="markdown-meta">{String(meta.title)}</p>
      <ul data-testid="markdown-toc">
        {headings.map((heading) => (
          <li>
            <a href={`#${heading.id}`}>{heading.text}</a>
          </li>
        ))}
      </ul>
      <article data-testid="markdown-body">
        <Post />
      </article>
      <button data-testid="markdown-count" onClick={() => count.value++}>
        {count.value}
      </button>
      <a href="/markdown/other" data-testid="markdown-link-other">
        other
      </a>
    </section>
  );
}
