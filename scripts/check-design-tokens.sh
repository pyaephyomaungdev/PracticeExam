#!/usr/bin/env bash
# Design-token guard: fails when an OFF-PALETTE hex color appears in UI chrome.
#
# Palette = every 6-digit hex defined in src/index.css (single source of truth — extend the
# palette there and this guard adapts automatically). Raw hex is allowed only when it IS a
# palette color (e.g. the sanctioned ink offset shadows) or is on the declared-exception list
# below. Anything else — a brand-new off-palette color like #38BDF8 — fails CI.
#
# Declared exceptions live here (with reasons) instead of being scattered through the code:
#   - src/tools/interactivePlayground.tsx  #0D9488  chart hover-probe / data-bar accent
#   - src/components/GeneratorStudioView.tsx  #38BDF8  compiler CLI terminal accent
set -uo pipefail
cd "$(dirname "$0")/.."

PALETTE="$(grep -rhoE '#[0-9A-Fa-f]{6}\b' src/index.css | tr 'a-f' 'A-F' | sort -u)"
EXCLUDE_HEX_RE='^#(0D9488|38BDF8)$'   # declared artifact accents (DESIGN.md exceptions)
EXCLUDE_FILES_RE='^src/(lib/(codeHighlight|paperExport|slideExport)|tools/ankiExporter)\.ts$'

VIOLATIONS=0
while IFS= read -r file; do
  while IFS= read -r hex; do
    HEX_UP="$(echo "$hex" | tr 'a-f' 'A-F')"
    if echo "$PALETTE" | grep -qF "$HEX_UP"; then continue; fi
    if echo "$HEX_UP" | grep -qE "$EXCLUDE_HEX_RE"; then continue; fi
    line="$(grep -niE "$hex" "$file" | head -1 | cut -d: -f1)"
    echo "  OFF-PALETTE HEX  $file:$line  $hex"
    VIOLATIONS=$((VIOLATIONS + 1))
  done < <(grep -ohE '#[0-9A-Fa-f]{6}\b' "$file" | sort -u)
done < <(find src/components src/tools src/hooks src/App.tsx -name '*.tsx' -o -name '*.ts' 2>/dev/null | grep -vE "$EXCLUDE_FILES_RE" | grep -v '\.test\.')

if [[ $VIOLATIONS -gt 0 ]]; then
  echo "✗ $VIOLATIONS off-palette hex color(s) in UI chrome."
  echo "  Use a token utility (text-ink, bg-magenta, …) or extend the palette in src/index.css"
  echo "  + DESIGN.md. Artifact-context colors (export/syntax/terminal) go in the exception"
  echo "  list at the top of scripts/check-design-tokens.sh — with a reason."
  exit 1
fi
echo "✓ design tokens: no off-palette hex in UI chrome"
