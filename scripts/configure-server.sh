#!/usr/bin/env bash
# Turns on RCON and the lean test profile in server/server.properties. The RCON password is taken
# from RCON_PASSWORD in .env, or generated and appended to .env (it is never printed).
# Restart the server afterwards.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROPS="$ROOT/server/server.properties"
ENV_FILE="$ROOT/.env"
[ -f "$PROPS" ] || { echo "No $PROPS yet; start the server once first." >&2; exit 1; }
touch "$ENV_FILE"

password="$(grep -E '^RCON_PASSWORD=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)"
if [ -z "$password" ]; then
  password="$(openssl rand -hex 16)"
  printf '\nRCON_PASSWORD=%s\n' "$password" >> "$ENV_FILE"
  echo "Generated an RCON password and saved it to .env."
fi

set_prop() {
  local key="$1" value="$2"
  if grep -qE "^${key}=" "$PROPS"; then
    local escaped
    escaped="$(printf '%s' "$value" | sed 's/[&|\\]/\\&/g')"
    sed -i.bak "s|^${key}=.*|${key}=${escaped}|" "$PROPS" && rm -f "$PROPS.bak"
  else
    printf '%s=%s\n' "$key" "$value" >> "$PROPS"
  fi
}

set_prop enable-rcon true
set_prop rcon.port "${RCON_PORT:-25575}"
set_prop rcon.password "$password"
set_prop broadcast-rcon-to-ops false
set_prop view-distance 6
set_prop simulation-distance 6
set_prop spawn-protection 0
echo "RCON enabled in server/server.properties. Restart the server to apply it."
