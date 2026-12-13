# Planner Voce (Android)

Dopo ogni telefonata arriva una notifica silenziosa «Era una prenotazione?» con due pulsanti. Con «Sì» l'assistente chiede a voce, in una sola frase, nome, date, persone e prezzo; se manca qualcosa dice cosa non ha capito e chiede solo quello. Dopo un «sì» finale crea la prenotazione nel planner (come *riserva* o *prenotata*).

- Nessun costo di AI: il dialogo è fatto con regole in italiano sul telefono (voce e riconoscimento di Android).
- Parla col planner via MCP con un token «Agente AI» (menu Collaboratori e agenti del planner).
- Non registra mai l'audio della chiamata: parte **dopo** che riagganci.
- Logica provata con `tools/CoreTest.java` (anche in GitHub Actions) e `tools/E2E.java` (contro un planner vero).
- Il workflow `.github/workflows/android-voce.yml` compila l'APK e lo pubblica in
  `https://github.com/giuseppe210992/alfa/releases/download/voce-latest/planner-voce.apk`.
- La chiave di firma (`app/firma.keystore`) è nel repository per permettere gli aggiornamenti: è una chiave per uso personale, non protegge nulla di segreto. Installa l'APK solo da questo indirizzo.
