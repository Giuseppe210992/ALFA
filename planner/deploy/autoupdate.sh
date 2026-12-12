#!/usr/bin/env bash
# Eseguito dal timer systemd ogni 5 minuti: se su GitHub il ramo seguito è cambiato, aggiorna il Planner.
# Non tocca mai i dati (/var/lib/planner), le impostazioni (/etc/planner.env) né Caddy/giot.ai.
set -euo pipefail
SRC_REPO="${SRC_REPO:-/opt/planner-src}"
[ -f /etc/planner-deploy.env ] && . /etc/planner-deploy.env
BRANCH="${BRANCH:-claude/awesome-maxwell-satdjl}"
cd "$SRC_REPO"
git fetch -q origin "$BRANCH"
LOCAL="$(git rev-parse HEAD)"; REMOTE="$(git rev-parse FETCH_HEAD)"
[ "$LOCAL" = "$REMOTE" ] && exit 0
CHANGED=1; git diff --quiet "$LOCAL" "$REMOTE" -- planner && CHANGED=0
git reset -q --hard "$REMOTE"
if [ "$CHANGED" = 1 ]; then exec bash planner/deploy/update.sh; fi
echo "Aggiornato a ${REMOTE:0:7} (nessuna modifica al planner)."
