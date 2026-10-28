// Differs between the two renders, so a title rewritten during hydration shows it.
export const title = () => (typeof window === "undefined" ? "Server side" : "Client side");

export default function TitlesHydrate() {
  return <p data-testid="titles-page">hydrate</p>;
}
