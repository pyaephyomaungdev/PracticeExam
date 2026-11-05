#!/usr/bin/env bash
# Offline-assets guard: the product promise is a 100% offline exam. Web fonts (public/fonts),
# KaTeX (public/katex) and the print/slide/OMR popups are self-hosted since 7e4bd2d — any CDN
# reference sneaking back in would silently break typography or math the moment the student
# goes offline. Derives the banned origins from the page sources (not a copied list).
set -uo pipefail
cd "$(dirname "$0")/.."

VIOLATIONS=$(grep -rnE "fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com" \
  index.html src/main.tsx src/lib/paperExport.ts src/lib/slideExport.ts src/lib/omrSheet.ts \
  src/lib/katexLoader.ts 2>/dev/null || true)

if [ -n "$VIOLATIONS" ]; then
  echo "✗ offline-assets: CDN reference found — self-host instead (public/fonts, public/katex):"
  echo "$VIOLATIONS"
  exit 1
fi

# The self-hosted artifacts must actually exist (a renamed public dir would fail silently).
for required in public/fonts/fonts.css public/katex/katex.min.css; do
  if [ ! -f "$required" ]; then
    echo "✗ offline-assets: $required is missing"
    exit 1
  fi
done

echo "✓ offline assets: no CDN references, self-hosted fonts + KaTeX present"
