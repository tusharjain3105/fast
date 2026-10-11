import { Ctx, state } from "@fast/core";

// PRD-99 fixture: `Ctx` is a type-only export, imported without `type`. The
// browser module must not ask @fast/core for it.
function pathOf(ctx: Ctx | undefined): string {
  return ctx?.url.pathname ?? "none";
}

export default function TypeImportPage() {
  const clicks = state(0);
  return (
    <section data-testid="type-import-page" style={{ padding: "1rem" }}>
      <p data-testid="type-import-path">{pathOf(undefined)}</p>
      <button type="button" data-testid="type-import-click" onClick={() => clicks.value++}>
        click
      </button>
      <span data-testid="type-import-clicks">{clicks}</span>
    </section>
  );
}
