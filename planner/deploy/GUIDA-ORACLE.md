# Planner su Oracle Cloud Free — guida da telefono

> Stato: **non provato su un'istanza Oracle reale**. Server e app sono testati in locale.

1. **Crea la VM** (console Oracle → Compute → Create instance): immagine *Ubuntu 22.04/24.04*, forma *Always Free* (VM.Standard.E2.1.Micro o Ampere A1), assegna IP pubblico, scarica/aggiungi la chiave SSH.
2. **Apri le porte (1° livello)**: Networking → VCN → Security List → Add Ingress Rules: sorgente `0.0.0.0/0`, TCP, porte `80` e `443`.
3. **Collegati via SSH** (da Android: Termius o la Cloud Shell di Oracle non basta, serve SSH verso la VM) e lancia:
   ```
   sudo apt-get install -y git
   git clone -b claude/awesome-maxwell-satdjl https://github.com/giuseppe210992/alfa.git
   sudo bash alfa/planner/deploy/setup.sh
   ```
   Lo script apre 80/443 anche nel firewall interno (2° livello), installa Node + Caddy (HTTPS automatico su `<ip>.sslip.io`) e stampa il link di accesso.
4. **Apri il link** stampato sul telefono → "Aggiungi a schermata Home". Il token titolare resta in `/etc/planner.env`: non condividerlo.
5. **Collaboratori e agenti**: menu → *Collaboratori e agenti*. Crea un accesso e copia link/token (mostrato una volta).

## Collegare Claude / agenti (MCP)
- URL: `https://<tuo-host>/mcp` — intestazione `Authorization: Bearer <token agente>`.
- Claude: Impostazioni → Connettori → connettore personalizzato. Qualunque client MCP "streamable HTTP" funziona. Usa *Agente sola lettura* se deve solo consultare.
- Strumenti: disponibilità, elenco/creazione/modifica/annullo prenotazioni, attività, costi, riepilogo finanze, sincronizza OTA. Gli agenti non cancellano mai: annullano. Tutto è nel *Registro Operazioni*.
- `giot.ai`: non so cosa accetti; se supporta MCP remoto o chiamate HTTP con Bearer, usa gli stessi dati.

## Sicurezza
Un token agente espone dati degli ospiti: usa *sola lettura* quando basta e revoca ciò che non usi. Backup giornalieri in `/var/lib/planner/backups` (ultimi 14).

## Se hai già un server con Caddy (es. giot.ai)
Lo script non sovrascrive il Caddyfile: lo copia e aggiunge un sito. Usa un tuo sottodominio (record DNS A verso l'IP della VM):
`sudo PLANNER_HOST=planner.roomandrelax.it bash alfa/planner/deploy/setup.sh` (porta interna 3100, cambiabile con `PLANNER_PORT`).

## Collegamento a giot.ai (Impostazioni → Connettori → Aggiungi connettore)
Nome `Planner`, indirizzo `https://<host>/mcp`, autenticazione *Chiave API (Authorization: Bearer)*, chiave = token *Agente AI* creato nel planner. Il planner deve essere raggiungibile da internet (è il server di giot.ai a chiamarlo).

## Aggiornamenti automatici da GitHub
Dopo l'installazione (`setup.sh`) la VM controlla GitHub ogni 5 minuti (`planner-update.timer`). Se il ramo seguito (file `/etc/planner-deploy.env`, variabile `BRANCH`) ha novità sul planner: controlla la sintassi, copia i file, riavvia e verifica `/healthz`; se non risponde torna alla versione precedente. Dati, utenti, impostazioni e Caddy non vengono toccati.
- Stato: `systemctl list-timers planner-update.timer` · log: `journalctl -u planner-update -n 20`.
- Cambiare ramo: modifica `BRANCH=` in `/etc/planner-deploy.env`.
- Chi può scrivere sul ramo seguito dal server decide cosa gira sulla VM: tieni protetto l'account GitHub.
