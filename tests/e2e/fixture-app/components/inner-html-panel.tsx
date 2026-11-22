// PRD-163: what tests/e2e/inner-html.spec.ts reads and clicks on each render mode's page.
import { state, trustedHtml } from "@fast/core";

const POST =
  '<h2 data-testid="post-title">Hello</h2><p data-testid="post-body">One &amp; <em>two</em></p>';

export function InnerHtmlPanel(props: { mode: string }): Node {
  const count = state(1);
  return (
    <section data-testid="inner-html-page">
      <h1 data-testid="inner-html-mode">{props.mode}</h1>
      <article data-testid="static-html" innerHTML={trustedHtml(POST)} />
      <div
        data-testid="live-html"
        innerHTML={trustedHtml(`<p>count <b data-testid="live-count">${count.value}</b></p>`)}
      />
      <button type="button" data-testid="bump" onClick={() => count.value++}>
        Bump
      </button>
    </section>
  );
}
