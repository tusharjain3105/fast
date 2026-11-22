import { routes } from "@fast/core";

export default function RoutesObjectTarget() {
  return (
    <div>
      <p data-testid="ro-target">target page</p>
      <a href={routes.routesObject.index} data-testid="ro-back">
        back
      </a>
    </div>
  );
}
