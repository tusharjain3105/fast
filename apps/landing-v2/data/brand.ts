// The framework's name, in one place: a rename (Phase 0) is this one line.
export const NAME = "Fast";

// Where a "docs/..." or "prds/..." path in this app's data links to. The public docs URL is
// not decided yet, so links point at the repository on GitHub until it is.
export const REPO_BASE = "https://github.com/tusharjain3105/fast/blob/main/";

export function repoLink(path: string): string {
  return `${REPO_BASE}${path}`;
}
