#!/usr/bin/env bash
# Bundle-size guard: fails when the entry chunk exceeds the budget.
# The entry is the module script dist/index.html loads. It used to be "the largest
# dist/assets/index-*.js", but once the app pages became lazy chunks the entry shrank below
# Mammoth's facade-less index-*.js chunk, and the guard would have measured the wrong file.
# Budget: 142 kB raw. The entry was 560 kB until the app and marketing pages became lazy chunks;
# it measured 123 kB on 2026-11-08, and the budget adds ~15% headroom. Raise it deliberately,
# never accidentally — a jump means an eager import crept into the entry graph.
set -uo pipefail
cd "$(dirname "$0")/.."

MAX_BYTES="${1:-145408}"   # 142 kB
if [[ ! -f dist/index.html ]]; then
  echo "✗ dist/index.html not found — run 'npm run build' first"
  exit 1
fi
src="$(grep -oE '<script type="module"[^>]*src="/assets/[^"]+\.js"' dist/index.html \
  | grep -oE 'src="/assets/[^"]+\.js"' | head -1 | sed -E 's/^src="\/(.*)"$/\1/')"
entry="dist/$src"
if [[ -z "$src" || ! -f "$entry" ]]; then
  echo "✗ no entry chunk found in dist/index.html (looked for a module script under /assets/)"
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
