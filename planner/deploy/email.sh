#!/usr/bin/env bash
# Configura l'invio email del Planner (Gmail). La password per app viene chiesta qui e NON resta nella cronologia.
# Uso: sudo bash email.sh mittente@gmail.com [destinatario-notifiche]
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Esegui con sudo"; exit 1; }
USER_MAIL="${1:?Indica la email Gmail mittente}"; NOTIFY="${2:-$USER_MAIL}"
read -rsp "Password per app di $USER_MAIL (16 caratteri, non compare a schermo): " PW; echo
[ -n "$PW" ] || { echo "Password vuota"; exit 1; }
sed -i '/^SMTP_USER=/d;/^SMTP_PASS=/d;/^NOTIFY_TO=/d;/^PUBLIC_URL=/d' /etc/planner.env
{ echo "SMTP_USER=$USER_MAIL"; echo "SMTP_PASS=$PW"; echo "NOTIFY_TO=$NOTIFY"; [ -n "${PUBLIC_URL:-}" ] && echo "PUBLIC_URL=$PUBLIC_URL"; } >> /etc/planner.env
chmod 600 /etc/planner.env; systemctl restart planner; echo "Fatto: email configurata e planner riavviato."
