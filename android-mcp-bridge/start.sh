#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${API_KEY:?API_KEY mancante}"
: "${TS_AUTHKEY:?TS_AUTHKEY mancante}"
if [ "${#API_KEY}" -lt 24 ]; then echo "API_KEY troppo corta (min 24)"; exit 1; fi

# Chiavi ADB persistenti (il filesystem di Render è effimero) -> niente prompt sul telefono.
mkdir -p "$HOME/.android"
if [ -n "${ADB_KEY_B64:-}" ] && [ -n "${ADB_PUB_B64:-}" ]; then
  printf '%s' "$ADB_KEY_B64" | base64 -d > "$HOME/.android/adbkey"
  printf '%s' "$ADB_PUB_B64" | base64 -d > "$HOME/.android/adbkey.pub"
  chmod 600 "$HOME/.android/adbkey"
fi

# Tailscale in userspace (niente root/TUN), stato solo in RAM (nodo effimero).
tailscaled --tun=userspace-networking --socks5-server=localhost:1055 \
  --state=mem: --statedir=/tmp/ts >/dev/null 2>&1 &
for _ in $(seq 1 20); do tailscale status >/dev/null 2>&1 && break; sleep 0.5; done

tailscale up --authkey="${TS_AUTHKEY}" --hostname="render-android-mcp" \
  --ssh=false --accept-dns=false --accept-routes=false >/dev/null

if [ -n "${ANDROID_TARGET:-}" ]; then
  for i in $(seq 1 5); do
    ALL_PROXY=socks5://localhost:1055 adb connect "$ANDROID_TARGET" && break
    echo "adb connect tentativo $i fallito"; sleep 3
  done
fi

# Il server non deve vedere i segreti che non gli servono.
unset TS_AUTHKEY ADB_KEY_B64 ADB_PUB_B64
exec node server.js
