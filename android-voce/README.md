# Planner Voce (Android)

Dopo ogni telefonata arriva una notifica silenziosa «Era una prenotazione?» con tre pulsanti (Prenotazione, Cancellazione, No). Con «Prenotazione» l'assistente chiede a voce, in una sola frase, nome, date, persone e prezzo; se manca qualcosa dice cosa non ha capito e chiede solo quello. Dopo un «sì» finale crea la prenotazione nel planner (come *riserva* o *prenotata*).

- Nessun costo di AI: il dialogo è fatto con regole in italiano sul telefono (voce e riconoscimento di Android).
- Parla col planner via MCP con un token «Agente AI» (menu Collaboratori e agenti del planner).
- Non registra mai l'audio della chiamata: parte **dopo** che riagganci.
- Logica provata con `tools/CoreTest.java` (anche in GitHub Actions) e `tools/E2E.java` (contro un planner vero).
- Il workflow `.github/workflows/android-voce.yml` compila l'APK e lo pubblica in
  `https://github.com/giuseppe210992/alfa/releases/download/voce-latest/planner-voce.apk`.
- La chiave di firma (`app/firma.keystore`) è nel repository per permettere gli aggiornamenti: è una chiave per uso personale, non protegge nulla di segreto. Installa l'APK solo da questo indirizzo.

## Cancellare a voce
Con «Cancellazione» (o dicendo «cancella la prenotazione di Rossi» all'inizio) l'assistente cerca il nome nel planner, ignora le già annullate e le passate. Se ci sono omonimi li elenca con camera e date («la prima… la seconda…») e scegli tu; poi riepiloga e cancella solo dopo un «sì». La prenotazione resta in archivio come «annullata».
