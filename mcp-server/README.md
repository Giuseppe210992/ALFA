# Room&Relax MCP

Server MCP **in sola lettura** per consultare camere, prezzi e disponibilità di Room&Relax (Scauri, Minturno) da Claude e ChatGPT.

## Tool

| Tool | Cosa fa |
|---|---|
| `list_rooms` | Camere, capienza, descrizione, fascia di prezzo |
| `check_availability` | Camere libere/occupate in un intervallo, con prezzo indicativo |
| `get_quote` | Preventivo con dettaglio per mese |
| `prepare_booking_request` | Link email/WhatsApp già compilati. **Non prenota e non salva dati personali** |

Nessuna prenotazione viene confermata automaticamente: BBPlan89 importa da Booking ma non esporta, quindi la conferma resta manuale.

## Disponibilità

Per ogni camera si leggono uno o più feed iCal, separati da virgola, dalle variabili d'ambiente:

```
ICAL_URLS_TRIPLA_CLASSIC=<url iCal Booking>,<altro calendario>
ICAL_URLS_CAMERA_203=...
ICAL_URLS_CAMERA_201=...
```

I link iCal contengono un token segreto: vanno solo nelle variabili d'ambiente dell'hosting, mai nel repository.

Regole prudenti: una camera è "libera" solo se **tutte** le fonti configurate rispondono e nessuna è occupata. Se non c'è nessuna fonte, o una non risponde (oltre 6 ore di cache), lo stato è "non verificabile". Le prenotazioni dirette che non sono su Booking vanno bloccate lì oppure inserite in un calendario aggiunto come fonte.

## Dati da confermare (`src/config.ts`)

- Camera 201: letto matrimoniale confermato; l'appartenenza a Room&Relax Scauri (Via Appia 808) è dedotta dall'indirizzo del sito.
- "Appartamento…" del planning BBPlan89: non in locazione, quindi non incluso.
- Terzo ospite nella Tripla Classic: supplemento non modellato.
- Imposta di soggiorno e durata minima: non modellate.

## Uso

```bash
npm install
npm test
npm run build && PORT=8787 npm start   # POST http://localhost:8787/mcp
```

Endpoint MCP: `POST /mcp` (stateless, Streamable HTTP). Salute: `GET /health`.
Limite: 60 richieste/minuto per IP.

## Deploy su Fly.io

Scelto per costi bassi e avvio rapido dopo l'inattività. Serve `flyctl` e un account Fly.

```bash
cd mcp-server
fly launch --no-deploy --copy-config --name roomandrelax-mcp   # usa fly.toml
fly secrets set ICAL_URLS_TRIPLA_CLASSIC="..." ICAL_URLS_CAMERA_203="..." ICAL_URLS_CAMERA_201="..."
fly deploy
curl https://roomandrelax-mcp.fly.dev/health   # ok
```

Per un dominio proprio (es. `mcp.roomandrelax.it`): `fly certs add mcp.roomandrelax.it` e un record CNAME verso `roomandrelax-mcp.fly.dev` nel DNS del dominio.
Il punto di connessione da inserire in Claude e ChatGPT è `https://<dominio>/mcp`.
