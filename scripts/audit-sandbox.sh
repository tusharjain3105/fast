#!/usr/bin/env bash
# Run a command against this checkout in a locked-down container: no network, read-only
# repo, scratch-only writes, empty environment, hard CPU, memory, pid and time limits.
# Usage: scripts/audit-sandbox.sh bun test packages/core/tests/ssr/escape.test.ts
set -euo pipefail

root="$(git rev-parse --show-toplevel)"
image="${AUDIT_SANDBOX_IMAGE:-oven/bun:1.4.5}"
limit="${AUDIT_SANDBOX_SECONDS:-180}"

# node_modules holds the host's native bindings, so checks that load oxc or other native
# addons need a Linux install and are reported as blocked rather than worked around.
exec docker run --rm --init \
  --user 65534:65534 \
  --network none \
  --read-only \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --memory 2g --memory-swap 2g --cpus 2 --pids-limit 512 \
  --ulimit fsize=268435456 --ulimit nofile=4096 \
  --tmpfs /scratch:rw,size=512m \
  -v "$root":/repo:ro \
  -w /repo \
  -e HOME=/scratch/home -e TMPDIR=/scratch -e BUN_INSTALL_CACHE_DIR=/scratch/cache \
  -e PATH=/usr/local/bin:/usr/bin:/bin \
  "$image" timeout "$limit" "$@"
