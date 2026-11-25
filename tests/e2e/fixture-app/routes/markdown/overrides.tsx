// PRD-164: `components` renders chosen Markdown elements with app components, raw HTML's
// elements included, and the overrides hydrate like any component.
import { state } from "@fast/core";

import Post from "../../content/markdown-post.md";

function Link(props: { href?: string; title?: string; children?: unknown }) {
  const { children, ...attributes } = props;
  return (
    <a {...attributes} class="md-link" data-testid="md-link">
      {children}
    </a>
  );
}

function Title(props: { id?: string; children?: unknown }) {
  const clicks = state(0);
  return (
    <h1 id={props.id} data-testid="md-title">
      {props.children}{" "}
      <button data-testid="md-title-button" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
    </h1>
  );
}

export default function MarkdownOverridesPage() {
  return (
    <article data-testid="markdown-overrides">
      <Post components={{ a: Link, h1: Title }} />
    </article>
  );
}
