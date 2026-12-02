# Android MCP Bridge (v2, hardened)

Server MCP (Streamable HTTP) che permette a Claude di controllare **il tuo** telefono Android via ADB,
raggiunto attraverso la rete privata Tailscale. Ospitabile gratis su Render (senza carta).

## Cosa cambia rispetto alla guida originale

| Problema nella guida | Correzione |
|---|---|
| `/mcp` era un'API REST inventata: Claude non sa parlarci | Vero protocollo MCP (`@modelcontextprotocol/sdk`, JSON-RPC su `POST /mcp`) |
| `adb shell` interpreta gli argomenti con la shell del telefono: `packageName` poteva iniettare comandi | Nome pacchetto validato con regex, interi per le coordinate, tasti da elenco chiuso; nessuna shell arbitraria |
| Denylist con "contiene" (aggirabile, e dimenticava tutto il resto) | **Allowlist** (`ALLOWED_PACKAGES`, default = nessuna app) + lista nera permanente per prefisso (Play Store, Impostazioni, Wallet, PayPal, Poste, installer, dialer…) |
| Confronto chiave con `!==` | Confronto a tempo costante (hash SHA-256 + `timingSafeEqual`), chiave minima 24 caratteri |
| Nessun limite richieste | Rate limit 60/min per IP, body max 16 KB |
| `curl \| sh` per Tailscale, container root | Binari Tailscale copiati dall'immagine ufficiale, utente non-root, nodo Tailscale effimero (`--state=mem:`) |
| Segreti restavano nell'ambiente di Node | `start.sh` li rimuove prima di avviare il server |
| Log senza audit | Audit di ogni azione (mai il testo digitato né le chiavi) |
| Connettori Claude spesso non permettono header custom | Token accettato in `x-api-key`, `Authorization: Bearer` **o** nel percorso `/mcp/<token>` |

Strumenti esposti: `list_devices`, `screenshot`, `open_app`, `press_key`, `tap`, `swipe`, e `type_text` (solo con `ENABLE_TEXT=true`).

## Setup

### 1. Telefono
1. Opzioni sviluppatore → attiva **Debug USB**.
2. Una volta, con cavo USB dal PC: `adb tcpip 5555` (il "Debug wireless" di Android 11+ usa porte casuali e non va bene per un collegamento fisso).
3. Installa Tailscale sul telefono e annota l'IP `100.x.y.z`.
4. Dal PC genera le chiavi ADB e prendi quelle già autorizzate: `~/.android/adbkey` e `adbkey.pub`, poi `base64 -w0 file`.

### 2. Tailscale (sicurezza di rete)
- Crea una auth key **Ephemeral**, **non riutilizzabile se possibile**, con **tag** `tag:android-bridge`.
- Nelle ACL consenti SOLO `tag:android-bridge` → il telefono sulla porta `5555`, e nient'altro:
  ```json
  {"acls":[{"action":"accept","src":["tag:android-bridge"],"dst":["IP-DEL-TELEFONO:5555"]}],
   "tagOwners":{"tag:android-bridge":["autogroup:admin"]}}
  ```
  Così, anche se Render venisse compromesso, non raggiunge il resto della tua rete.

### 3. Render
1. Carica questa cartella in un repository GitHub (**privato**) e crea un *Web Service* Docker, piano Free (oppure usa `render.yaml`).
2. Variabili d'ambiente:

| Variabile | Valore |
|---|---|
| `API_KEY` | `openssl rand -hex 32` |
| `TS_AUTHKEY` | chiave Tailscale del punto 2 |
| `ANDROID_TARGET` | `100.x.y.z:5555` |
| `ADB_KEY_B64`, `ADB_PUB_B64` | chiavi ADB in base64 |
| `ALLOWED_PACKAGES` | es. `com.android.chrome,com.google.android.youtube` |
| `ENABLE_TEXT` | `false` (metti `true` solo se serve) |

### 4. Claude
Aggiungi un connettore MCP remoto con URL `https://<servizio>.onrender.com/mcp/<API_KEY>`
(oppure `/mcp` con header `x-api-key` / Bearer se il tuo client li supporta).
Il token nell'URL può finire nei log di Render/proxy: usalo solo se non hai alternative e ruotalo se sospetti una fuga.

## Uso come assistente per le app dei clienti (voce)

Flusso: parli con l'app Claude sul telefono (modalità vocale) → Claude chiama il connettore → legge lo schermo (`read_screen`/`screenshot`) → tocca e scrive → **tu confermi prima di ogni invio**.

Configurazione per questo uso:
1. `ENABLE_TEXT=true` e installa sul telefono **ADBKeyboard** (`com.android.adbkeyboard`), attivandola come tastiera: senza, accenti ed emoji non si scrivono via ADB.
2. Metti in `ALLOWED_PACKAGES` solo le app clienti che ti servono.
3. WhatsApp e simili sono bloccati di default. Per sbloccarli di proposito: `HARD_DENY_OVERRIDE=com.whatsapp` (e aggiungi `com.whatsapp` ad `ALLOWED_PACKAGES`). Play Store, Impostazioni, banche e Wallet restano bloccati.
4. `type_unicode` scrive ma **non invia**: l'invio resta un tocco separato, da fare solo dopo il tuo "sì". Dillo a Claude nelle istruzioni del progetto: "mai inviare a un cliente senza conferma".
5. Dati dei clienti: lo schermo passa da Claude e dal server. Valuta l'informativa privacy/GDPR verso i clienti.

Strumenti aggiuntivi: `read_screen` (elementi con coordinate, password oscurate), `long_press`, `type_unicode`.

## Limiti da conoscere
- Piano gratuito Render: va in sleep dopo 15 min, ~30–60 s al risveglio.
- Chi ha la chiave può comandare il telefono (tap, schermo, app in allowlist): trattala come una password, e tieni il telefono bloccato con PIN (l'ADB non lo aggira).
- Lo screenshot può mostrare dati sensibili a schermo.
- Il rate limit è in memoria (si azzera al riavvio).
- L'immagine Docker non è stata costruita in questo ambiente (Docker assente): testa il primo deploy dai log di Render.

## Sviluppo
`npm ci && npm test` (6 test: validazione, auth, MCP end-to-end con adb simulato, rate limit).
