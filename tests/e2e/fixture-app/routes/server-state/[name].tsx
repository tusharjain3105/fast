import { compute, type LoaderArgs, type PageProps, snapshot, state, url } from "@fast/core";

import {
  loaderHits,
  pathCompute,
  seen,
  shared,
  storeModuleId,
} from "../../stores/server-state.store";

const pageModuleId = Math.random().toString(36).slice(2, 8);
const routeState = state("unset");
const routeCompute = compute(() => url.pathname);

export async function loader({ params, query }: LoaderArgs<"/server-state/[name]">) {
  loaderHits.value += 1;
  seen.push(params.name);
  shared.loaderMode = params.name;
  const delay = Number(query.delay ?? 0);
  if (delay > 0) await Bun.sleep(delay);
  return {
    name: params.name,
    urlInLoader: url.pathname,
    loaderModeAfterAwait: shared.loaderMode,
    hits: loaderHits.value,
  };
}

export default function Page({ data }: PageProps<typeof loader>): Node {
  // Snapshots of the values before the writes below: snapshot() and peek() are not
  // reactive aliases, a `const` of the same reads would be (PRD-124).
  const previous = snapshot(() => shared.mode);
  shared.mode = data.name;
  const routePrevious = routeState.peek();
  routeState.value = data.name;
  return (
    <section>
      <p data-testid="ss-name">{data.name}</p>
      <p data-testid="ss-url">{url.pathname}</p>
      <p data-testid="ss-url-loader">{data.urlInLoader}</p>
      <p data-testid="ss-compute">{pathCompute.value}</p>
      <p data-testid="ss-previous">{previous}</p>
      <p data-testid="ss-shared">{shared.mode}</p>
      <p data-testid="ss-loader-mode">{data.loaderModeAfterAwait}</p>
      <p data-testid="ss-hits">{String(data.hits)}</p>
      <p data-testid="ss-store-id">{storeModuleId}</p>
      <p data-testid="ss-page-id">{pageModuleId}</p>
      <p data-testid="ss-route-previous">{routePrevious}</p>
      <p data-testid="ss-route-compute">{routeCompute.value}</p>
      <p data-testid="ss-seen">{String(seen.length)}</p>
    </section>
  ) as Node;
}
