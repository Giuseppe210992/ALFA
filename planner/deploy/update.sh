#!/usr/bin/env bash
# Copia i file nuovi, riavvia il Planner e controlla che risponda; se no, torna alla versione precedente.
set -euo pipefail
SRC="${SRC_REPO:-/opt/planner-src}/planner"; APP="${APP_DIR:-/opt/planner}"
RESTART="${RESTART_CMD:-systemctl restart planner}"
PORT="$(grep -oP 'PORT=\K[0-9]+' /etc/systemd/system/planner.service 2>/dev/null | head -1 || true)"; PORT="${PORT:-3100}"
HEALTH="${HEALTH_CMD:-curl -fsS -m 5 http://127.0.0.1:$PORT/healthz}"
node --check "$SRC/server/server.mjs" || { echo "RIFIUTATO: server.mjs ha errori di sintassi, resto sulla versione attuale."; exit 1; }
rm -rf "$APP.prev"; cp -a "$APP" "$APP.prev"
for f in index.html manifest.webmanifest sw.js icon-512.png; do [ -f "$SRC/$f" ] && cp "$SRC/$f" "$APP/$f"; done
mkdir -p "$APP/server"; cp "$SRC/server/server.mjs" "$APP/server/server.mjs"
$RESTART; sleep "${HEALTH_WAIT:-3}"
if $HEALTH >/dev/null 2>&1; then echo "Aggiornamento riuscito."; exit 0; fi
echo "ERRORE: il planner non risponde dopo l'aggiornamento: torno alla versione precedente."
rm -rf "$APP"; mv "$APP.prev" "$APP"; $RESTART; exit 1
