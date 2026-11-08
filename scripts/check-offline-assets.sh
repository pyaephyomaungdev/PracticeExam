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

# Everything index.html loads, both exam routes and the lazy pages on the way to an exam (Home,
# Bank, Exam setup) plus Settings must be in that list: since the app pages became lazy chunks,
# a missing one means the bank list or the exam setup cannot open offline.
OFFLINE_PAGES="ExamSessionView ExamReviewView HomeView BankView ExamSetupView SettingsView"
route_chunks=""
for page in $OFFLINE_PAGES; do
  chunk="$(cd dist && ls assets/"$page"-*.js 2>/dev/null | head -1)"
  if [ -z "$chunk" ]; then
    echo "✗ offline-assets: no $page-*.js chunk in dist/assets (renamed or no longer lazy? update this check)"
    exit 1
  fi
  route_chunks="$route_chunks /$chunk"
done
for url in $(grep -oE '/assets/[^"]+\.(js|css)' dist/index.html) $route_chunks; do
  if ! grep -qF "\"$url\"" "$SW"; then
    echo "✗ offline-assets: $url is not in the $SW precache list"
    exit 1
  fi
done

# A Myanmar bank first opened offline needs the Myanmar face already cached: the Noto Sans
# Myanmar file(s) covering the Myanmar block (U+1000-109F) in fonts.css must be in SHELL_URLS.
# Regenerated font files get new names, so this catches a stale precache entry.
myanmar_fonts="$(awk 'BEGIN { RS = "}" } /Noto Sans Myanmar/ && /U\+1000-109F/ {
  if (match($0, /\/fonts\/[^)]+\.woff2/)) print substr($0, RSTART, RLENGTH)
}' public/fonts/fonts.css | sort -u)"
if [ -z "$myanmar_fonts" ]; then
  echo "✗ offline-assets: public/fonts/fonts.css has no Noto Sans Myanmar face for U+1000-109F"
  exit 1
fi
for url in $myanmar_fonts; do
  if ! grep -qF "'$url'" "$SW"; then
    echo "✗ offline-assets: $url (Noto Sans Myanmar) is not in the $SW SHELL_URLS precache"
    exit 1
  fi
done

# The print export links /katex/katex.min.css, so the worker must cache that path too.
if ! grep -qF "url.pathname.startsWith('/katex/')" "$SW"; then
  echo "✗ offline-assets: $SW does not cache /katex/ (print export KaTeX stylesheet)"
  exit 1
fi

echo "✓ offline assets: no CDN references, self-hosted fonts + KaTeX present, $SW precaches $precached files"
