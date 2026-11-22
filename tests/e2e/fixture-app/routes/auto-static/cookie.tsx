// PRD-160: no renderMode, but it reads a cookie, so it stays ssr.
import { server } from "@fast/core";

export default function AutoCookiePage() {
  return <p data-testid="auto-flavour">{server?.cookies.get("flavour") ?? "none"}</p>;
}
