// PRD-110: a sibling outside nested/, so leaving nested/ removes its layout.
export default function NestedSiblingPage() {
  return <section data-testid="nested-sibling-page">outside nested</section>;
}
