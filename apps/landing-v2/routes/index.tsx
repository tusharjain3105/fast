import { preference } from "@fast/core";

import { NAME } from "../data/brand";
import { CHECKED } from "../data/comparison";
import { Demo } from "./_parts/demo";
import { Matrix } from "./_parts/matrix";
import { Features, GetStarted, Numbers, Others, Soon } from "./_parts/sections";

// Built once and served to everyone, so its CSP seals Fast's inline blocks with hashes. The
// theme is a preference (fast.config.ts): Fast's head script puts it on <html> before the
// first paint.
export const renderMode = "static";

export const title = `${NAME}: change one value, write one node`;

export default function Home() {
  const theme = preference("theme");
  const toggleTheme = (): void => {
    theme.value = theme.value === "light" ? "dark" : "light";
  };

  return (
    <div class="page">
      <a class="skip" href="#main">
        Skip to content
      </a>
      <header class="top">
        <a class="wordmark" href="/" aria-label={`${NAME}, home`}>
          {NAME}
        </a>
        <nav class="top-nav" aria-label="Sections">
          <a href="#compare">Compare</a>
          <a href="#numbers">Numbers</a>
          <a href="#soon">Soon</a>
          <a href="#start">Start</a>
        </nav>
        <button
          type="button"
          class="theme-toggle"
          data-testid="theme-toggle"
          aria-label="Switch between dark and light"
          onClick={toggleTheme}
        >
          <span class="theme-dark-label">Light</span>
          <span class="theme-light-label">Dark</span>
        </button>
      </header>

      <main id="main">
        <section class="hero" aria-labelledby="hero-title">
          <h1 id="hero-title">
            Change one value.
            <br />
            {NAME} writes one node.
          </h1>
          <p class="lede">
            {NAME} is a full-stack TypeScript framework on Bun. Components run once; a state change
            goes straight to the DOM node that reads it. Nothing re-renders, so there is nothing to
            memoize.
          </p>
          <Demo />
          <p class="hero-start">
            <code>cd apps && bun create fast my-app</code>
            <span>
              Inside the {NAME} repo; not on npm yet. <a href="#start">How to start</a>
            </span>
          </p>
        </section>

        <section class="section" id="ships" aria-labelledby="ships-title">
          <h2 id="ships-title">What {NAME} ships</h2>
          <p class="section-lede">
            The highlights, each with the doc that proves it and a straight answer on which of the
            other five also has it.
          </p>
          <Features />
        </section>

        <section class="section" id="compare" aria-labelledby="compare-title">
          <h2 id="compare-title">Feature by feature</h2>
          <p class="section-lede">
            Six projects that are not all the same kind of thing: Elysia is a server framework and
            Vite a build tool, so a UI row reads n/a for one and a server row n/a for the other.
            Every cell links its proof: {NAME}'s docs, or the other project's own docs, checked{" "}
            {CHECKED}.
          </p>
          <Matrix />
        </section>

        <section class="section" id="numbers" aria-labelledby="numbers-title">
          <h2 id="numbers-title">Measured, with the method</h2>
          <Numbers />
        </section>

        <section class="section" id="others" aria-labelledby="others-title">
          <h2 id="others-title">Where the others win</h2>
          <Others />
        </section>

        <section class="section" id="soon" aria-labelledby="soon-title">
          <h2 id="soon-title">Coming soon</h2>
          <p class="section-lede">Approved and planned. Each links its PRD.</p>
          <Soon />
        </section>

        <section class="section" id="start" aria-labelledby="start-title">
          <h2 id="start-title">Try it</h2>
          <GetStarted />
        </section>
      </main>

      <footer class="foot">
        <p>
          This page is a {NAME} app: static render mode, the default strict CSP, no font files, no
          analytics. Comparison checked {CHECKED}; sources are in{" "}
          <code>apps/landing-v2/data/comparison.ts</code>. Links into the repository stand in for
          the public docs until their URL is decided.
        </p>
      </footer>
    </div>
  );
}
