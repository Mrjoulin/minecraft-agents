#!/usr/bin/env bash
# Prints the raw wikitext of a Minecraft Wiki page, with the numbers that rendered views and the wiki MCP lose.
# Follows one redirect. Usage: scripts/wiki.sh "Ender Dragon" | grep -i perch
set -euo pipefail
if [ $# -ne 1 ]; then
  echo "usage: $0 <page title>" >&2
  exit 1
fi
fetch() {
  curl -sfL -m 30 -A "minecraft-agents-research (university project)" "https://minecraft.wiki/w/${1// /_}?action=raw"
}
TEXT="$(fetch "$1")"
TARGET="$(printf '%s\n' "$TEXT" | sed -n 's/^#REDIRECT \[\[\([^]#|]*\).*/\1/p' | head -1)"
if [ -n "$TARGET" ]; then TEXT="$(fetch "$TARGET")"; fi
printf '%s\n' "$TEXT"
