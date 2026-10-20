import { compute, type LoaderArgs, type PageProps, searchParam, state } from "@fast/core";

// PRD-132: a debounced search box, a throttled slider (PRD-135), push-history pagination and a reload filter
// on one loader page, so a test can tell a shallow write from a navigation. The pagination links
// (PRD-135) are server-rendered from page.href(), so they work with JavaScript off.
export async function loader({
  query,
}: LoaderArgs<"/search-params">): Promise<{ cat: string; page: string }> {
  return { cat: query.cat ?? "all", page: query.page ?? "1" };
}

const ITEMS = ["hat", "boots", "scarf", "belt", "gloves", "socks", "shirt", "shorts"];
const PER_PAGE = 3;

export default function SearchParamsPage({ data }: PageProps<typeof loader>): Node {
  const q = searchParam("q", { default: "" });
  const page = searchParam("page", { default: 1, history: "push" });
  const cat = searchParam("cat", { default: "all", reload: true });
  // PRD-135: a bound slider writes per input event, so the history call is throttled.
  const vol = searchParam("vol", { ...searchParam.int, default: 0 });
  const bumps = state(0);

  const matches = compute(() => ITEMS.filter((item) => item.includes(q.value)));
  const shown = compute(() =>
    matches.value.slice((page.value - 1) * PER_PAGE, page.value * PER_PAGE).join(","),
  );

  return (
    <section data-testid="search-params-page">
      <input data-testid="sp-q" bind:value={q} />
      <p data-testid="sp-q-out">{`q=${q.value}`}</p>
      <p data-testid="sp-page-out">{`page=${page.value}`}</p>
      <p id="results" data-testid="sp-shown">
        {shown}
      </p>
      <button type="button" data-testid="sp-next" onClick={() => (page.value += 1)}>
        next
      </button>
      <select data-testid="sp-cat" bind:value={cat}>
        <option value="all">all</option>
        <option value="feet">feet</option>
      </select>
      <input type="range" min="0" max="100" data-testid="sp-vol" bind:value={vol} />
      <p data-testid="sp-vol-out">{`vol=${vol.value}`}</p>
      <p data-testid="sp-cat-data">{`cat=${data.cat}`}</p>
      <p data-testid="sp-page-data">{`page-data=${data.page}`}</p>
      <nav>
        <a href={page.href(Math.max(1, page.value - 1))} data-testid="sp-link-prev">
          prev
        </a>
        <a href={page.href(page.value + 1)} data-testid="sp-link-next">
          next
        </a>
      </nav>
      <a href="/search-params?page=2" data-testid="sp-link-page-2">
        page 2
      </a>
      <a href="/links/x" data-testid="sp-link-away">
        away
      </a>
      <a href="#results" data-testid="sp-link-hash">
        results
      </a>
      <button type="button" data-testid="sp-bump" onClick={() => (bumps.value += 1)}>
        {compute(() => String(bumps.value))}
      </button>
    </section>
  ) as Node;
}
