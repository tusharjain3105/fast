#!/usr/bin/env bash
# Runs a tool over files in the git index only, so an untracked local folder such as
# apps/sample-2026-10-11 never reaches bun fmt or oxlint. New files count once `git add`ed.
# Usage: git-files.sh <extended-regex> <command> [args...]
set -euo pipefail
pattern=$1
shift
files=()
while IFS= read -r -d '' f; do
  [ -e "$f" ] && files+=("$f")
done < <(git ls-files -z --cached |
  grep -zE "$pattern" | grep -zvE '^\.claude/')
[ ${#files[@]} -gt 0 ] || exit 0
exec "$@" "${files[@]}"
