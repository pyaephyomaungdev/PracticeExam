#!/usr/bin/env bash
# Offline-assets guard: the product promise is a 100% offline exam. Web fonts (public/fonts),
# KaTeX (public/katex) and the print/slide/OMR popups are self-hosted since 7e4bd2d — any CDN
# reference sneaking back in would silently break typography or math the moment the student
# goes offline. Derives the banned origins from the page sources (not a copied list).
# Also checks the built service worker (dist/sw.js), so run it after the build.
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

# The build writes its asset list into the service worker (sw-precache-manifest in
# vite.config.ts). Without it, only chunks fetched since the last deploy work offline.
SW=dist/sw.js
if [ ! -f "$SW" ] || [ ! -f dist/index.html ]; then
  echo "✗ offline-assets: $SW or dist/index.html is missing — run the build first"
  exit 1
fi
precached="$(grep -E '^const PRECACHE_URLS = ' "$SW" | grep -oE '"/assets/[^"]+"' | grep -c .)"
if [ "$precached" -eq 0 ]; then
  echo "✗ offline-assets: $SW has an empty precache list (the build did not rewrite it)"
  exit 1
fi

# Everything index.html loads and both exam routes must be in that list.
exam_chunks="$(cd dist && ls assets/ExamSessionView-*.js assets/ExamReviewView-*.js 2>/dev/null)"
if [ "$(echo "$exam_chunks" | grep -c .)" -lt 2 ]; then
  echo "✗ offline-assets: ExamSessionView/ExamReviewView chunks not found (renamed? update this check)"
  exit 1
fi
for url in $(grep -oE '/assets/[^"]+\.(js|css)' dist/index.html) $(echo "$exam_chunks" | sed 's|^|/|'); do
  if ! grep -qF "\"$url\"" "$SW"; then
    echo "✗ offline-assets: $url is not in the $SW precache list"
    exit 1
  fi
done

# The print export links /katex/katex.min.css, so the worker must cache that path too.
if ! grep -qF "url.pathname.startsWith('/katex/')" "$SW"; then
  echo "✗ offline-assets: $SW does not cache /katex/ (print export KaTeX stylesheet)"
  exit 1
fi

echo "✓ offline assets: no CDN references, self-hosted fonts + KaTeX present, $SW precaches $precached files"
