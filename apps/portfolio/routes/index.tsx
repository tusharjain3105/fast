import { AppExample, Comparison, Framework, Hero, Studio, UseCases } from "./_landing";

// This route renders at request time using the FAST server.
export const renderMode = "ssr";

export default function Landing() {
  return (
    <main id="top">
      <Hero />
      <Framework />
      <AppExample />
      <Studio />
      <UseCases />
      <Comparison />
    </main>
  );
}
