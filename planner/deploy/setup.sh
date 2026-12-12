#!/usr/bin/env bash
# Installa il Planner su Ubuntu (Oracle Cloud Always Free). NON PROVATO su Oracle reale.
# Uso:  sudo bash setup.sh        (dentro la cartella del repo clonato)
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Esegui con sudo"; exit 1; }
REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/planner; DATA=/var/lib/planner
PORT_APP="${PLANNER_PORT:-3100}"
if [ -n "${PLANNER_HOST:-}" ]; then HOST="$PLANNER_HOST"; else IP="$(curl -fsS https://api.ipify.org)"; HOST="${IP//./-}.sslip.io"; fi
apt-get update -y; apt-get install -y curl ca-certificates debian-keyring debian-archive-keyring apt-transport-https gpg
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -; apt-get install -y nodejs; fi
if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt | sed 's#^deb #deb [signed-by=/usr/share/keyrings/caddy.gpg] #' > /etc/apt/sources.list.d/caddy.list
  apt-get update -y; apt-get install -y caddy; fi
id planner >/dev/null 2>&1 || useradd --system --home "$DATA" --shell /usr/sbin/nologin planner
mkdir -p "$APP/server" "$DATA"; cp "$REPO_DIR/index.html" "$REPO_DIR/manifest.webmanifest" "$REPO_DIR/sw.js" "$REPO_DIR/icon-512.png" "$APP/"; cp "$REPO_DIR/server/server.mjs" "$APP/server/"
chown -R planner:planner "$DATA"
[ -f /etc/planner.env ] || { echo "ADMIN_TOKEN=$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 40)" > /etc/planner.env; chmod 600 /etc/planner.env; }
cat > /etc/systemd/system/planner.service <<UNIT
[Unit]
Description=Planner Room&Relax
After=network.target
[Service]
User=planner
EnvironmentFile=/etc/planner.env
Environment=PORT=$PORT_APP HOST=127.0.0.1 DATA_DIR=$DATA STATIC_DIR=$APP
ExecStart=/usr/bin/node $APP/server/server.mjs
Restart=always
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$DATA
PrivateTmp=true
[Install]
WantedBy=multi-user.target
UNIT
# Caddy: se esiste già una configurazione (es. giot.ai) la conservo e AGGIUNGO il sito, con copia di sicurezza
if [ -s /etc/caddy/Caddyfile ] && ! grep -qE "^${HOST//./\\.}[[:space:]]*(,|\{)" /etc/caddy/Caddyfile; then
  cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak.$(date +%s)"; printf '\n%s {\n  encode gzip\n  reverse_proxy 127.0.0.1:%s\n}\n' "$HOST" "$PORT_APP" >> /etc/caddy/Caddyfile
elif [ ! -s /etc/caddy/Caddyfile ]; then printf '%s {\n  encode gzip\n  reverse_proxy 127.0.0.1:%s\n}\n' "$HOST" "$PORT_APP" > /etc/caddy/Caddyfile; fi
# aggiornamento automatico da GitHub (ogni 5 minuti), senza mai più toccare la VM
BRANCH_NOW="$(git -C "$REPO_DIR" rev-parse --abbrev-ref HEAD 2>/dev/null || echo claude/awesome-maxwell-satdjl)"
ORIGIN="$(git -C "$REPO_DIR" remote get-url origin 2>/dev/null || echo https://github.com/giuseppe210992/alfa.git)"
[ -d /opt/planner-src/.git ] || git clone -q --branch "$BRANCH_NOW" "$ORIGIN" /opt/planner-src
[ -f /etc/planner-deploy.env ] || echo "BRANCH=$BRANCH_NOW" > /etc/planner-deploy.env
cat > /etc/systemd/system/planner-update.service <<UNIT2
[Unit]
Description=Aggiornamento Planner da GitHub
After=network-online.target
[Service]
Type=oneshot
ExecStart=/bin/bash /opt/planner-src/planner/deploy/autoupdate.sh
UNIT2
cat > /etc/systemd/system/planner-update.timer <<UNIT3
[Unit]
Description=Controlla ogni 5 minuti se ci sono aggiornamenti del Planner
[Timer]
OnBootSec=2min
OnUnitActiveSec=5min
[Install]
WantedBy=timers.target
UNIT3
# firewall del sistema (Oracle Ubuntu blocca 80/443 con iptables)
if command -v iptables >/dev/null; then
  for p in 80 443; do iptables -C INPUT -p tcp --dport $p -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp --dport $p -j ACCEPT; done
  command -v netfilter-persistent >/dev/null && netfilter-persistent save || true; fi
systemctl daemon-reload; systemctl enable --now planner; systemctl enable --now planner-update.timer; caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy || systemctl restart caddy
. /etc/planner.env
echo; echo "FATTO. Apri sul telefono:"; echo "  https://$HOST/#t=$ADMIN_TOKEN"
echo "Salva il link (contiene il token da titolare). MCP per gli agenti: https://$HOST/mcp"
