#!/usr/bin/env bash
# Type-checks only git-tracked files, so an untracked local folder such as
# apps/sample-2026-10-11 cannot fail `check`. Mirrors the root tsconfig.json `include`
# globs but takes the file list from the git index; the root tsconfig.json still serves editors.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
config=.tsconfig.check.json
trap 'rm -f "$config"' EXIT
git ls-files -z --cached |
  grep -zE '^(packages/[^/]+/(src|tests)/|apps/[^/]+/|scripts/).*\.(ts|tsx|mts|cts)$' |
  grep -zvE '(^|/)(node_modules|\.fast|dist|test-results)/|^\.claude/' |
  bun -e '
    const files = (await Bun.stdin.text()).split("\0").filter((f) => f && require("fs").existsSync(f));
    await Bun.write(process.argv[1], JSON.stringify({ extends: "./tsconfig.json", include: [], files }));
  ' "$config"
tsc --noEmit -p "$config" "$@"
