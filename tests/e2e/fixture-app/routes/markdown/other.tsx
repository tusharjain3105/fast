// PRD-164: reached by client navigation, so the Markdown is built in the browser.
import Post from "../../content/markdown-post.md";

export default function MarkdownOtherPage() {
  return (
    <article data-testid="markdown-other">
      <Post />
    </article>
  );
}
