import { CONTACT, UNITS } from "./config.js";

/** Dati del titolare: letti da segreti Cloudflare, mai scritti nel repository. */
export interface Legal {
  name: string;
  /** Facoltativa: una persona fisica senza partita IVA non la imposta. Non inserire il codice fiscale. */
  vat?: string;
  address: string;
}

export function legalFromEnv(env: Record<string, string | undefined>): Legal | null {
  const name = env.LEGAL_NAME?.trim();
  const vat = env.LEGAL_VAT?.trim();
  const address = env.LEGAL_ADDRESS?.trim();
  if (!name || !address) return null;
  return vat ? { name, vat, address } : { name, address };
}

const UPDATED = "30 novembre 2026";

const vatPart = (l: Legal) => (l.vat ? `, P. IVA ${esc(l.vat)}` : "");

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — Room&amp;Relax</title>
<link rel="icon" type="image/png" href="/icon.png">
<style>
  :root { color-scheme: light dark; --fg:#1d2733; --bg:#fff; --muted:#5b6673; --line:#dfe4ea; --accent:#0b6e8a; }
  @media (prefers-color-scheme: dark) { :root { --fg:#e6ebf0; --bg:#14181d; --muted:#9aa6b2; --line:#2a323b; --accent:#6cc4dd; } }
  body { margin:0; background:var(--bg); color:var(--fg); font:16px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif; }
  main { max-width:46rem; margin:0 auto; padding:1.5rem 1rem 4rem; }
  h1 { font-size:1.7rem; line-height:1.25; margin:.2rem 0 .3rem; }
  h2 { font-size:1.15rem; margin:2rem 0 .4rem; }
  p, li { margin:.5rem 0; } ul { padding-left:1.2rem; }
  .muted { color:var(--muted); font-size:.9rem; }
  a { color:var(--accent); } nav { border-bottom:1px solid var(--line); padding:.8rem 1rem; }
  nav a { margin-right:1rem; text-decoration:none; font-weight:600; }
  code { background:var(--line); padding:.1rem .35rem; border-radius:4px; word-break:break-all; }
</style>
</head>
<body>
<nav><a href="/docs">Documentazione</a><a href="/privacy">Privacy</a><a href="/termini">Termini d'uso</a></nav>
<main>
${body}
</main>
</body>
</html>`;
}

export function privacyPage(l: Legal): string {
  return layout(
    "Informativa sulla privacy",
    `<h1>Informativa sulla privacy</h1>
<p class="muted">Aggiornata al ${UPDATED}</p>

<h2>1. Titolare del trattamento</h2>
<p>${esc(l.name)}, ${esc(l.address)}${vatPart(l)}.<br>
Contatto per la privacy: <a href="mailto:${CONTACT.email}">${CONTACT.email}</a>.</p>

<h2>2. Che cos'è questo servizio</h2>
<p>Room&amp;Relax mette a disposizione un connettore che permette ad assistenti basati su intelligenza artificiale (per esempio Claude e ChatGPT) di consultare le nostre camere a Scauri (Minturno), i prezzi e la disponibilità indicativa. Il servizio è in sola lettura: non effettua prenotazioni né pagamenti.</p>

<h2>3. Quali dati trattiamo</h2>
<ul>
<li><strong>Parametri della richiesta</strong>: date di arrivo e partenza, numero di ospiti e camera scelta. Servono solo a calcolare la risposta e non vengono salvati dal servizio.</li>
<li><strong>Nome dell'ospite</strong>, solo se l'utente lo fornisce all'assistente per preparare una richiesta di prenotazione. Viene inserito nel testo del messaggio restituito all'utente e non viene salvato dal servizio.</li>
<li><strong>Dati tecnici di connessione</strong> (per esempio l'indirizzo IP): sono trattati dal fornitore dell'infrastruttura per erogare il servizio e proteggerlo da abusi. Il servizio non conserva archivi propri con dati personali degli utenti.</li>
<li><strong>Calendari di occupazione</strong>: per indicare la disponibilità usiamo soltanto le date di occupazione delle camere. Non leggiamo né mostriamo nomi o dati di chi ha prenotato.</li>
</ul>

<h2>4. Finalità e base giuridica</h2>
<p>Rispondere alle richieste dell'utente e consentirgli di contattarci per una prenotazione (art. 6, par. 1, lett. b, GDPR); garantire la sicurezza e il corretto funzionamento del servizio (art. 6, par. 1, lett. f, GDPR).</p>

<h2>5. Richieste di prenotazione</h2>
<p>Il servizio prepara un messaggio che l'utente sceglie liberamente di inviarci via email o WhatsApp. Quando lo fa, i dati contenuti nel messaggio (per esempio nome, recapito, date) ci arrivano come comunicazione diretta e li trattiamo per rispondere e gestire la prenotazione, conservandoli per il tempo necessario e per gli obblighi di legge applicabili alle strutture ricettive. In caso di soggiorno confermato, la raccolta dei dati degli ospiti avviene con modalità e informative dedicate.</p>

<h2>6. Destinatari dei dati</h2>
<ul>
<li>Il fornitore dell'infrastruttura su cui gira il servizio (Cloudflare, Inc.), in qualità di responsabile del trattamento.</li>
<li>Le piattaforme di intelligenza artificiale utilizzate dall'utente (per esempio Anthropic o OpenAI), che trattano la conversazione secondo le proprie informative. Room&amp;Relax non controlla tale trattamento.</li>
</ul>
<p>Non vendiamo dati personali e non li utilizziamo per profilazione o pubblicità.</p>

<h2>7. Trasferimenti fuori dallo Spazio economico europeo</h2>
<p>I fornitori sopra indicati possono trattare dati anche fuori dall'UE, con le garanzie previste dal GDPR (decisioni di adeguatezza o clausole contrattuali standard).</p>

<h2>8. Conservazione</h2>
<p>Il servizio non conserva i dati delle richieste. I messaggi che ci vengono inviati sono conservati per il tempo necessario a gestire la richiesta e adempiere agli obblighi di legge.</p>

<h2>9. I tuoi diritti</h2>
<p>Puoi chiedere l'accesso ai tuoi dati, la rettifica, la cancellazione, la limitazione, la portabilità e opporti al trattamento (artt. 15-22 GDPR) scrivendo a <a href="mailto:${CONTACT.email}">${CONTACT.email}</a>. Hai inoltre il diritto di presentare reclamo al Garante per la protezione dei dati personali (<a href="https://www.garanteprivacy.it">garanteprivacy.it</a>).</p>

<h2>10. Minori</h2>
<p>Il servizio non è rivolto ai minori.</p>

<h2>11. Modifiche</h2>
<p>Possiamo aggiornare questa informativa; la versione in vigore è sempre quella pubblicata a questo indirizzo, con la data di aggiornamento.</p>`,
  );
}

export function termsPage(l: Legal): string {
  return layout(
    "Termini d'uso",
    `<h1>Termini d'uso</h1>
<p class="muted">Aggiornati al ${UPDATED}</p>

<h2>1. Chi siamo</h2>
<p>Il servizio è offerto da ${esc(l.name)}, ${esc(l.address)}${vatPart(l)} (di seguito «Room&amp;Relax»). Contatti: <a href="mailto:${CONTACT.email}">${CONTACT.email}</a>, ${CONTACT.phone}.</p>

<h2>2. Oggetto del servizio</h2>
<p>Il servizio consente di consultare tramite assistenti di intelligenza artificiale l'elenco delle camere, i prezzi indicativi e la disponibilità indicativa, e di preparare una richiesta di prenotazione da inviarci via email o WhatsApp.</p>

<h2>3. Natura informativa</h2>
<p>Le informazioni fornite hanno valore puramente indicativo e non costituiscono offerta al pubblico né conferma di prenotazione. La disponibilità può cambiare in qualsiasi momento, anche per prenotazioni ricevute da altri canali.</p>

<h2>4. Prezzi</h2>
<p>I prezzi indicati sono a notte, per camera (non a persona) e variano in base al mese. Eventuali imposte di soggiorno, supplementi o condizioni particolari sono comunicati al momento della conferma.</p>

<h2>5. Prenotazione</h2>
<p>La prenotazione si considera effettuata solo quando Room&amp;Relax la conferma per iscritto. Il servizio non raccoglie pagamenti: le modalità di pagamento e le condizioni di cancellazione sono concordate con la struttura al momento della conferma.</p>

<h2>6. Assistenti di intelligenza artificiale</h2>
<p>Gli assistenti possono commettere errori nel riportare o interpretare le informazioni. Prima di prendere decisioni basate su date e prezzi, ti invitiamo a verificarli con noi.</p>

<h2>7. Uso consentito</h2>
<p>È vietato un uso del servizio che ne comprometta il funzionamento, inclusi richieste automatizzate eccessive o tentativi di accesso non autorizzato. Possiamo limitare o bloccare gli accessi abusivi.</p>

<h2>8. Disponibilità del servizio</h2>
<p>Il servizio è fornito «così com'è» e può essere sospeso, modificato o interrotto in qualsiasi momento, anche senza preavviso.</p>

<h2>9. Responsabilità</h2>
<p>Nei limiti consentiti dalla legge, Room&amp;Relax non risponde di danni derivanti dall'uso delle informazioni indicative fornite dal servizio. Restano salvi i diritti inderogabili dei consumatori e la responsabilità che non può essere esclusa per legge.</p>

<h2>10. Proprietà intellettuale</h2>
<p>Nomi, marchi, testi e immagini di Room&amp;Relax restano di proprietà dei rispettivi titolari e non possono essere usati senza autorizzazione, salvo per la normale consultazione del servizio.</p>

<h2>11. Legge applicabile e foro competente</h2>
<p>I presenti termini sono regolati dalla legge italiana. Per i consumatori resta competente il foro del luogo di residenza o domicilio, ove previsto dalla legge.</p>

<h2>12. Privacy</h2>
<p>Il trattamento dei dati personali è descritto nell'<a href="/privacy">informativa sulla privacy</a>.</p>`,
  );
}

export function docsPage(): string {
  const rooms = UNITS.map(
    (u) => `<li><strong>${esc(u.name)}</strong> — ${esc(u.property)}, max ${u.maxGuests} ospiti. ${esc(u.description)}</li>`,
  ).join("\n");
  return layout(
    "Documentazione",
    `<h1>Room&amp;Relax per assistenti AI</h1>
<p>Room&amp;Relax è un B&amp;B a Scauri (Minturno, LT). Questo servizio permette a Claude e ChatGPT di rispondere a domande su camere, prezzi e disponibilità, e di preparare una richiesta di prenotazione.</p>

<h2>Cosa puoi chiedere</h2>
<ul>
<li>«Quali camere sono libere a Scauri dal 10 al 12 luglio 2027 per 2 persone?»</li>
<li>«Quanto costa una notte ad agosto?»</li>
<li>«Prepara una richiesta per la Camera 203 dal 20 al 22 luglio per 2 persone.»</li>
</ul>

<h2>Strumenti</h2>
<ul>
<li><code>list_rooms</code>: elenca le camere con capienza e descrizione.</li>
<li><code>check_availability</code>: mostra quali camere risultano disponibili in un intervallo di date, con prezzo indicativo.</li>
<li><code>get_quote</code>: calcola il prezzo indicativo di un soggiorno con il dettaglio per mese.</li>
<li><code>prepare_booking_request</code>: prepara un messaggio già compilato da inviare via email o WhatsApp.</li>
</ul>
<p>Tutti gli strumenti sono in sola lettura: non effettuano prenotazioni, non raccolgono pagamenti e non salvano dati.</p>

<h2>Camere</h2>
<ul>
${rooms}
</ul>
<p>Prezzi indicativi a notte, per camera (non a persona): da 40 € in bassa stagione fino a 100 € ad agosto.</p>

<h2>Limiti</h2>
<ul>
<li>La disponibilità è indicativa e va sempre confermata dalla struttura.</li>
<li>Il servizio non gestisce pagamenti né cancellazioni.</li>
<li>Soggiorni oltre 30 notti: contattare direttamente la struttura.</li>
</ul>

<h2>Come collegarlo</h2>
<p>Indirizzo del server MCP (nessun accesso richiesto): <code>https://[questo-sito]/mcp</code>. In Claude: Impostazioni → Connettori → Aggiungi connettore personalizzato.</p>

<h2>Supporto</h2>
<p>Email: <a href="mailto:${CONTACT.email}">${CONTACT.email}</a> · Telefono/WhatsApp: ${CONTACT.phone} · Sito: <a href="${CONTACT.website}">${CONTACT.website}</a></p>
<p>Vedi anche l'<a href="/privacy">informativa sulla privacy</a> e i <a href="/termini">termini d'uso</a>.</p>`,
  );
}
