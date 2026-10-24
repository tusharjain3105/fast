import { NAME, repoLink } from "../../data/brand";
import { COMPETITORS, GROUPS, STRENGTHS } from "../../data/comparison";
import { FEATURES } from "../../data/features";
import { BENCH_RUN, NUMBERS, PAGE_JS } from "../../data/numbers";
import { SOON } from "../../data/soon";

function names(ids: string[]): string {
  const list = COMPETITORS.filter((c) => ids.includes(c.id)).map((c) => c.name);
  if (list.length < 2) return list.join("");
  return `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

// What the matrix says about the other five for this feature, in a sentence.
function elsewhere(rowId: string): string {
  const row = GROUPS.flatMap((g) => g.rows).find((r) => r.id === rowId);
  if (!row) return "";
  const yes = COMPETITORS.filter((c) => row.others[c.id].value === "yes").map((c) => c.id);
  const partly = COMPETITORS.filter((c) => row.others[c.id].value === "partial").map((c) => c.id);
  if (rowId === "runtime") return "Elysia is Bun first too; the rest run on Node and more.";
  if (yes.length === 0 && partly.length === 0) return "None of the other five has this built in.";
  const parts: string[] = [];
  if (yes.length > 0) parts.push(`Also in ${names(yes)}.`);
  if (partly.length > 0) parts.push(`Partly, or with setup, in ${names(partly)}.`);
  return parts.join(" ");
}

export function Features() {
  return (
    <ol class="features">
      {FEATURES.map((feature) => (
        <li class="feature" id={`f-${feature.id}`}>
          <div class="feature-text">
            <h3>{feature.title}</h3>
            <p>{feature.body}</p>
            <p class="feature-elsewhere">
              {elsewhere(feature.row)} <a href={`#row-${feature.row}`}>See the row</a>
              {" · "}
              <a href={repoLink(feature.doc)}>Docs</a>
            </p>
          </div>
          {feature.code ? (
            <pre class="code">
              <code>{feature.code}</code>
            </pre>
          ) : null}
          {feature.shot ? (
            <figure class="shot">
              <img
                src={feature.shot.src}
                alt={feature.shot.alt}
                width={feature.shot.width}
                height={feature.shot.height}
                loading="lazy"
                decoding="async"
              />
              <figcaption>Screenshot of {NAME} running, captured with Playwright.</figcaption>
            </figure>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function kilobytes(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function Numbers() {
  return (
    <div class="numbers">
      <table class="number-table">
        <caption class="sr-only">Measured numbers, each with its method</caption>
        <thead>
          <tr>
            <th scope="col">Measured</th>
            <th scope="col">What</th>
            <th scope="col">How</th>
          </tr>
        </thead>
        <tbody>
          {NUMBERS.map((number) => (
            <tr data-testid={`number-${number.id}`}>
              <td class="number-value">{number.display}</td>
              <th scope="row" class="number-label">
                {number.label}
              </th>
              <td class="number-method">{number.method}</td>
            </tr>
          ))}
          <tr data-testid="number-page-js">
            <td class="number-value">{kilobytes(PAGE_JS.gzipBytes)}</td>
            <th scope="row" class="number-label">
              of JavaScript, gzipped, on this page
            </th>
            <td class="number-method">
              Every script the page loads under fast start, {kilobytes(PAGE_JS.rawBytes)} before
              gzip. The page's e2e re-measures it on each run and fails if it drifts more than 5%.
            </td>
          </tr>
        </tbody>
      </table>
      <p class="numbers-run">
        Measured {BENCH_RUN.date} with <code>{BENCH_RUN.command}</code> at commit {BENCH_RUN.commit}
        , on {BENCH_RUN.machine}, a working laptop rather than a quiet benchmark host. Medians; the
        method for each is in <a href={repoLink(BENCH_RUN.readme)}>bench/README.md</a>. Head-to-head
        numbers against the other frameworks will appear once that suite is published.
      </p>
    </div>
  );
}

const GAPS = [
  {
    text: "Not on npm yet. A project lives inside the Fast repository, where the workspace resolves.",
    href: "docs/getting-started/index.mdx",
  },
  {
    text: "Bun only, on purpose. If you deploy to Node or an edge runtime, pick something else.",
    href: "docs/README.md",
  },
  {
    text: "No streaming SSR: a page renders in full before any of it is sent. PRD-102 is a design draft, not yet planned.",
    href: "prds/prd-102-async-components/prd.md",
  },
  {
    text: "Route paths and params are untyped strings. TanStack Start and Next.js check links at compile time (PRD-88).",
    href: "prds/prd-88-route-types/prd.md",
  },
  {
    text: "Lists are the exception to one-node updates: For re-runs every row on each update, which puts it behind Solid, Svelte, React and Vue on every list update measured, append included (PRD-94).",
    href: "prds/prd-94-for-touches-only-changes/prd.md",
  },
  {
    text: "Forms need JavaScript to submit. Next.js forms work without it (PRD-49).",
    href: "prds/prd-49-form-progressive-enhancement/prd.md",
  },
  {
    text: "New: no plugin ecosystem, no hosting partners, few examples outside this repository.",
    href: "docs/README.md",
  },
];

export function Others() {
  return (
    <div class="others">
      <div>
        <h3>What they do better</h3>
        <ul class="plain-list">
          {COMPETITORS.map((competitor) => (
            <li>
              <strong>{competitor.name}.</strong> {STRENGTHS[competitor.id].text}{" "}
              <a href={STRENGTHS[competitor.id].href} rel="noopener">
                Source
              </a>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <h3>Where {NAME} falls short today</h3>
        <ul class="plain-list">
          {GAPS.map((gap) => (
            <li>
              {gap.text} <a href={repoLink(gap.href)}>Why</a>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function Soon() {
  return (
    <ol class="soon" data-testid="soon">
      {SOON.map((item) => (
        <li>
          <a href={repoLink(item.href)} class="soon-prd">
            PRD-{item.prd}
          </a>
          <span class="soon-title">{item.title}</span>
          <span class="soon-what">{item.what}</span>
        </li>
      ))}
    </ol>
  );
}

export function GetStarted() {
  return (
    <div class="start">
      <p>
        {NAME} is not on npm yet, so a new app lives inside a checkout of the {NAME} repository.
        From its root:
      </p>
      <pre class="code code-shell" data-testid="start-commands">
        <code>{`bun install
cd apps
bun create fast my-app   # or: bunx create-fast my-app
cd my-app
bun install
bun run dev          # app and Studio at /__studio`}</code>
      </pre>
      <p>
        <code>bun create fast</code> and <code>bunx create-fast</code> run the same scaffolder,
        linked from the workspace. It asks for a starter (the blog, or a blank app), Tailwind,
        SQLite, a protected /admin area, git and install. Outside the repository both fetch from
        npm, where <code>create-fast</code> is not {NAME}'s yet, so run them from <code>apps/</code>{" "}
        until {NAME} is published.{" "}
        <a href={repoLink("docs/getting-started/index.mdx")}>Get started guide</a>
      </p>
    </div>
  );
}
