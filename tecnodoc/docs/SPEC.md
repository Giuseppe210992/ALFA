# TECNODOC – specifica Fase 1

App Android offline per leggere documenti e compilare la modulistica dell'ufficio.
Nessun server, nessuna AI esterna, nessun LLM sul telefono.

## Decisioni confermate
- Archivio: solo sul telefono (cifrato), esportazione PDF manuale.
- Utenti: più collaboratori, un archivio per telefono, licenza offline firmata con scadenza.
- Proposte di acquisto e incarichi di vendita restano nel programma Tecnocasa: **fuori ambito**.
- Fattura: IVA 22%; numero e data inseriti a mano dall'utente; l'anno è sempre quello corrente.
- Acqualatina e TARI: oltre ai documenti d'identità si acquisiscono bolletta (Acqualatina) e visura catastale (TARI, dati catastali) da foto.
- Antiriciclaggio: si inseriscono solo i dati letti dai documenti. PEP, titolare effettivo e rischio restano all'utente e al cliente.
- Patente, targhe e titolo di studio sono facoltativi e non vengono compilati.
- Regola generale: ciò che non è nei dati resta vuoto; ogni dato letto va confermato dall'utente.

## Fonti dei dati
| Fonte | Dati |
|---|---|
| Carta d'identità / passaporto (MRZ + OCR) | cognome, nome, data e luogo di nascita, sesso, cittadinanza, estremi documento |
| Tessera sanitaria / codice fiscale | codice fiscale (verifica del carattere di controllo) |
| Bolletta | codice anagrafico, numero utenza, matricola contatore, lettura, indirizzo di fornitura |
| Visura catastale | foglio, particella, subalterno, categoria, classe, rendita, vani, mq |
| Inserimento manuale | numero e data fattura, importi, prezzi, assegno, date, telefono, email |

## Metodo di compilazione
- PDF con campi (residenza): scrittura nei campi.
- PDF senza campi: overlay sul PDF originale con coordinate misurate.
- Word (antiriciclaggio, nulla a pretendere): conversione in PDF e overlay.
- Importi: cifre e lettere generate dallo stesso valore e confrontate.

## Fasi
1. Motore OCR, anagrafica, acquisizione documenti.
2. Importazione PDF originali e compilazione.
3. Archivio pratiche, sicurezza, esportazione, APK firmato (GitHub Actions, ramo `build-output`).
