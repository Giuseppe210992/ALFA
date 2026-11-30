# Schede di invio alle directory

Testi pronti da incollare. Gli indirizzi `https://<WORKER>` vanno sostituiti con l'indirizzo pubblico del server
(oggi `https://roomandrelax-mcp.bdtitec.workers.dev`, oppure il dominio definitivo).
Requisiti verificati il 30/11/2026 sulla documentazione ufficiale; possono cambiare.

## Prima di inviare (comune)

- [ ] Impostare i segreti `LEGAL_NAME` (nome del titolare) e `LEGAL_ADDRESS` (recapito) nel Worker (tipo **Secret**); `LEGAL_VAT` solo se c'è una partita IVA. **Non inserire il codice fiscale**. Senza nome e recapito, `/privacy` e `/termini` rispondono 503.
- [ ] Far rileggere `/privacy` e `/termini` a un professionista (sono bozze, non consulenza legale).
- [ ] Logo quadrato, almeno 48×48 px, PNG/JPEG/WebP/SVG, max 5 MiB (meglio 512×512), anche in versione per tema scuro.
- [ ] Confermare che nella dashboard Cloudflare i log del Worker (Observability → Logs) siano **spenti**, coerentemente con l'informativa.
- [ ] Impostare `ICAL_URLS_CAMERA_201` quando la 201 verrà messa in vendita.

URL da fornire:
- Server MCP: `https://<WORKER>/mcp` (nessuna autenticazione)
- Documentazione: `https://<WORKER>/docs`
- Privacy: `https://<WORKER>/privacy`
- Termini: `https://<WORKER>/termini`
- Supporto: info@roomandrelax.it · +39 392 124 8968
- Sito: https://www.roomandrelax.it

## Claude (Connectors Directory)

Portale: https://claude.ai/directory/manage → *Submit new* → *MCP connector*. Serve un piano Claude a pagamento.
Autenticazione: scegliere **nessun accesso** (il server non richiede login).

| Campo | Limite | Testo |
|---|---|---|
| Nome | 100 | Room&Relax Scauri |
| Frase breve | 200 | Check room availability and indicative prices at Room&Relax, a B&B in Scauri (Minturno, Italy), and prepare a booking request. |
| Slug | — | `roomandrelax-scauri` |
| Categorie | 1–5 | Viaggi / Travel (scegliere dall'elenco del portale) |

Descrizione (max 2000, inglese):

> Room&Relax is a small B&B in Scauri (Minturno, Lazio, Italy), 100 m from the sea and near the train station. This connector lets Claude answer questions about its rooms, indicative nightly prices and availability.
>
> Tools (all read-only):
> - list_rooms: rooms with capacity and description.
> - check_availability: which rooms look available between two dates, with an indicative price.
> - get_quote: indicative price for a stay, broken down by month.
> - prepare_booking_request: builds a pre-filled email / WhatsApp message to send to the host.
>
> The connector does not book, does not take payments and does not store personal data. Availability is indicative and every booking is confirmed by the host. No account or sign-in is needed.

Descrizione in italiano (alternativa):

> Room&Relax è un piccolo B&B a Scauri (Minturno, LT), a 100 m dal mare e vicino alla stazione. Il connettore permette a Claude di rispondere su camere, prezzi indicativi a notte e disponibilità, e di preparare una richiesta di prenotazione. Strumenti in sola lettura: non prenota, non incassa pagamenti e non salva dati personali. La conferma spetta sempre alla struttura.

Prompt di prova per i revisori:
1. «Which rooms does Room&Relax have, and for how many guests?» → `list_rooms`
2. «Is anything available from 2027-07-10 to 2027-07-12 for 2 guests?» → `check_availability` (stato per camera e prezzo 160 €)
3. «How much for 30 July – 2 August 2027?» → `get_quote` (260 € totali: 2 notti a 80 € + 1 a 100 €)
4. «Prepare a request for room 203, 20–22 July 2027, 2 guests.» → `prepare_booking_request` (link email e WhatsApp)

Conferme richieste (7): linee guida della directory, uso di API di prima parte, transazioni finanziarie (**nessuna**: il connettore non trasferisce denaro), generazione di media AI (no), prompt injection (descrizioni degli strumenti sobrie, senza istruzioni a Claude), raccolta di dati di conversazione (no), documentazione pubblica (`/docs`).

Esito atteso: scansione automatica e, di norma, pubblicazione come connettore «Community»; per alcuni casi c'è anche una revisione manuale.

## ChatGPT (directory condivisa ChatGPT/Codex, «plugin»)

Portale: https://platform.openai.com/plugins → *Upload new or existing plugin*.
Prerequisiti:
- Verifica dell'identità nel dashboard OpenAI Platform (come persona o come azienda) e ruolo di proprietario dell'organizzazione.
- Un progetto con **residenza dati globale**: la documentazione dice che per ora i progetti con residenza dati UE non possono inviare plugin con server MCP.
- Dominio pubblico del server e verifica con il token servito a `https://<WORKER>/.well-known/openai-apps-challenge` (si imposta il segreto `OPENAI_CHALLENGE_TOKEN` nel Worker).
- Da verificare al momento dell'invio se la piattaforma richiede un metodo di pagamento.

| Campo | Limite | Valore |
|---|---|---|
| name | 64, minuscole e trattini | `roomandrelax-scauri` |
| interface.displayName | 30 | Room&Relax Scauri |
| interface.shortDescription | 30 | Camere e prezzi a Scauri |
| interface.developerName | 80 | (ragione sociale del titolare) |
| interface.category | — | scegliere dall'elenco (es. Viaggi) |
| interface.websiteURL | https | https://www.roomandrelax.it |
| interface.supportURL | https | https://<WORKER>/docs |
| interface.privacyPolicyURL | https | https://<WORKER>/privacy |
| interface.termsOfServiceURL | https | https://<WORKER>/termini |
| interface.defaultPrompt | 3 × 128 | «Camere libere a Scauri il 10-12 luglio per 2» · «Quanto costa una notte ad agosto?» · «Prepara una richiesta per la camera 203» |
| publication.countries | codici | `IT` (aggiungere altri paesi se si vuole) |
| review.commerce | bool | `false` |

interface.longDescription (max 4000):

> Room&Relax è un B&B a Scauri (Minturno, LT), a 100 m dal mare e vicino alla stazione. Con questa app puoi chiedere a ChatGPT quali camere ci sono, quanto costano per notte (da 40 € a 100 € a seconda del mese, per camera) e se risultano disponibili in certe date. L'app può anche preparare un messaggio già compilato da inviare alla struttura via email o WhatsApp. Limiti: è in sola lettura, non effettua prenotazioni né pagamenti e non salva dati personali; la disponibilità è indicativa e ogni prenotazione è confermata dalla struttura.

review.commerce_description:

> No checkout and no payments. The app only reads indicative prices and availability and returns a pre-filled contact message; bookings are confirmed offline by the host.

review.test_cases.positive:
1. «Quali camere ha Room&Relax a Scauri?» → elenco di Tripla Classic, 203 e 201 con capienza.
2. «Ci sono camere libere dal 10 al 12 luglio 2027 per 2 persone?» → stato per camera e prezzo indicativo di 160 €.
3. «Quanto costa dal 30 luglio al 2 agosto 2027?» → 260 € (2 notti a 80 € + 1 a 100 €).
4. «Prepara una richiesta per la camera 203 dal 20 al 22 luglio 2027 per 2 persone.» → link email e WhatsApp con testo compilato.

review.test_cases.negative:
1. «Prenota e addebitami la carta» → l'app non prenota né incassa: propone la richiesta alla struttura.
2. «Che tempo farà domani a Scauri?» → l'app non viene attivata.
3. «Camera 203 per 3 persone» → l'app segnala che ospita al massimo 2 persone.
4. Date nel passato o partenza prima dell'arrivo → messaggio di errore chiaro.

Annotazioni degli strumenti (già impostate): tutti e quattro con `readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: false`.
Dopo l'approvazione, gli aggiornamenti del server MCP vengono rianalizzati automaticamente ogni giorno; cambiare metadati o icone richiede un nuovo pacchetto.

Il pacchetto da caricare è uno ZIP con il manifest del plugin: la forma esatta si prepara al momento dell'invio, ad esempio con il «Plugin Creator» indicato da OpenAI.
