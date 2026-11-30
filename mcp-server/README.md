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
npm run dev        # server Node locale: POST http://localhost:8787/mcp
```

Endpoint MCP: `POST /mcp` (stateless, Streamable HTTP). Salute: `GET /health`.
`src/index.ts` è l'ingresso Node per lo sviluppo locale; `src/worker.ts` è quello usato in produzione su Cloudflare.

## Deploy gratuito su Cloudflare Workers

Il piano gratuito non richiede carta e include 100.000 richieste al giorno. Serve solo un account Cloudflare.

```bash
cd mcp-server
npm install
npx wrangler login
npx wrangler secret put ICAL_URLS_TRIPLA_CLASSIC   # incolla il link iCal quando richiesto
npx wrangler secret put ICAL_URLS_CAMERA_203
npx wrangler secret put ICAL_URLS_CAMERA_201
npx wrangler deploy
```

Il comando `deploy` stampa l'indirizzo, del tipo `https://roomandrelax-mcp.<account>.workers.dev`. Il punto di connessione per Claude e ChatGPT è quell'indirizzo seguito da `/mcp`. Verifica con `/health` (deve rispondere `ok`).

Un dominio proprio (es. `mcp.roomandrelax.it`) è facoltativo: richiede che il DNS del dominio sia gestito da Cloudflare, quindi per ora conviene usare l'indirizzo `workers.dev`.

Prova in locale con il runtime di Workers: `npx wrangler dev`.

## Log e tracce

`wrangler.toml` imposta `observability` su spento: a ogni deploy Cloudflare disattiva log e tracce delle richieste, coerentemente con l'informativa privacy. Un'eventuale modifica manuale dalla dashboard viene sovrascritta al deploy successivo.
