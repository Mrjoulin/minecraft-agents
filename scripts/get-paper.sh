#!/usr/bin/env bash
# Downloads the latest stable Paper build for Minecraft 1.21.4 into server/paper.jar and checks its
# SHA-256 against the value the PaperMC downloads API gives for that build (https://fill.papermc.io).
#
#   ./scripts/get-paper.sh                 download and verify
#   ./scripts/get-paper.sh --prime-cache   also start Paper's patcher once (it downloads Mojang's server
#                                          jar), so test runs can share server/cache, libraries and versions
#
# Needs curl, jq and shasum or sha256sum. Not part of `npm install`: it downloads from the network, so
# run it yourself. server/ is not in git.
set -euo pipefail

MC_VERSION="${MC_VERSION:-1.21.4}"
API="https://fill.papermc.io/v3/projects/paper/versions/${MC_VERSION}/builds"
# The API refuses generic agents such as curl's default.
USER_AGENT="minecraft-agents-research/1.0 (https://github.com/Mrjoulin/minecraft-agents)"
SERVER_DIR="$(cd "$(dirname "$0")/.." && pwd)/server"
TARGET="${SERVER_DIR}/paper.jar"

for tool in curl jq; do
  command -v "$tool" >/dev/null || { echo "get-paper: $tool is required" >&2; exit 1; }
done
if command -v sha256sum >/dev/null; then
  sha256() { sha256sum "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null; then
  sha256() { shasum -a 256 "$1" | cut -d' ' -f1; }
else
  echo "get-paper: sha256sum or shasum is required" >&2
  exit 1
fi

mkdir -p "$SERVER_DIR"
builds="$(curl -fsS -H "User-Agent: ${USER_AGENT}" "$API")"
# The newest STABLE build (the API lists builds newest first).
build="$(jq -c 'map(select(.channel == "STABLE")) | .[0] // empty' <<<"$builds")"
if [ -z "$build" ]; then
  echo "get-paper: no stable Paper build for ${MC_VERSION} at ${API}" >&2
  exit 1
fi
id="$(jq -r '.id' <<<"$build")"
url="$(jq -r '.downloads."server:default".url // empty' <<<"$build")"
expected="$(jq -r '.downloads."server:default".checksums.sha256 // empty' <<<"$build")"
if [ -z "$url" ] || [ -z "$expected" ]; then
  echo "get-paper: the API answer for build ${id} has no download URL or SHA-256; not downloading" >&2
  exit 1
fi

echo "get-paper: Paper ${MC_VERSION} build ${id}"
echo "get-paper: ${url}"
tmp="$(mktemp "${SERVER_DIR}/paper.jar.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
curl -fsSL -H "User-Agent: ${USER_AGENT}" -o "$tmp" "$url"

actual="$(sha256 "$tmp")"
if [ "$actual" != "$expected" ]; then
  echo "get-paper: SHA-256 mismatch (expected ${expected}, got ${actual}); keeping nothing" >&2
  exit 1
fi
mv "$tmp" "$TARGET"
trap - EXIT
echo "get-paper: saved ${TARGET} (SHA-256 verified)"

if [ "${1:-}" = "--prime-cache" ]; then
  echo "get-paper: running Paper's patcher once in ${SERVER_DIR} (downloads Mojang's server jar)"
  (cd "$SERVER_DIR" && java -Dpaperclip.patchonly=true -jar paper.jar)
fi
echo "get-paper: done. Run scenarios on it with: npm run sim -- run <scenario> --flavour paper"
