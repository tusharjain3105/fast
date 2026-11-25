// PRD-164: an imported .md file that tests/e2e/markdown-pages.spec.ts edits while dev runs.
import Imported from "../../content/markdown-hmr.md";

export default function MarkdownHmrImportPage() {
  return (
    <section data-testid="markdown-hmr-import">
      <Imported />
    </section>
  );
}
