#!/usr/bin/env bash
# Bundle-size guard: fails when the entry chunk exceeds the budget.
# Budget: 600 kB raw (current ~558 kB + headroom for one feature). Raise it deliberately,
# never accidentally — a jump means an eager import crept into the entry graph.
set -uo pipefail
cd "$(dirname "$0")/.."

MAX_BYTES="${1:-614400}"   # 600 kB
entry="$(ls -S dist/assets/index-*.js 2>/dev/null | head -1)"
if [[ -z "$entry" ]]; then
  echo "✗ no entry chunk found — run `npm run build` first"
  exit 1
fi
bytes="$(wc -c < "$entry")"
kB=$((bytes / 1024))
max_kB=$((MAX_BYTES / 1024))
if [[ $bytes -gt $MAX_BYTES ]]; then
  echo "✗ entry chunk $kB kB > budget ${max_kB} kB ($entry)"
  echo "  Audit the eager import graph (a lazy module probably became static again)."
  exit 1
fi
echo "✓ entry chunk $kB kB ≤ ${max_kB} kB budget ($entry)"
