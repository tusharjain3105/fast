// PRD-161: links built from the routes object, server-rendered and rendered on the client.
import { routes, Show, state } from "@fast/core";

export default function RoutesObjectPage() {
  const shown = state(false);
  return (
    <div>
      <a href={routes.routesObject.target} data-testid="ro-static">
        target
      </a>
      <a href={routes.routesObject.id({ id: "a b" })} data-testid="ro-param">
        item a b
      </a>
      <a
        href={routes.routesObject.id({ id: "x/y" }, { query: { tab: ["one", "two"] } })}
        data-testid="ro-query"
      >
        item x/y
      </a>
      <button type="button" data-testid="ro-show" onClick={() => (shown.value = true)}>
        show client links
      </button>
      <Show when={shown}>
        <p>
          <a href={routes.routesObject.target} data-testid="ro-client-static">
            target
          </a>
          <a href={routes.routesObject.id({ id: "a b" })} data-testid="ro-client-param">
            item a b
          </a>
        </p>
      </Show>
    </div>
  );
}
