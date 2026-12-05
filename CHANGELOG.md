# Changelog tecnico

Per chi sviluppa il CRM, persone e agenti: cosa è cambiato, dove, con quali migrazioni e con quali
trappole. Le novità per chi **usa** il CRM, in parole semplici, stanno in
[src/domain/news.ts](src/domain/news.ts) (finestra «Novità» e pagina `/novita`).

Regole:

- ogni modifica va in cima, sotto «Non ancora pubblicato», con lo SHA quando c'è;
- al deploy la sezione prende la data di pubblicazione;
- se la modifica si vede usando il CRM, aggiungi anche la novità in `src/domain/news.ts`;
- il repository è pubblico: niente indirizzi, utenti o segreti del server.

## 2026-12-05, terza pubblicazione

Dalla revisione ChatGPT, arrivata dopo la pubblicazione; due difetti presenti da prima, confermati
da un giudice.

### Correzioni

- Spedizioni: su una spedizione `creata` con il ritiro di oggi ancora prenotabile non si confrontava
  l'importo mostrato (`rebookQuoted` andava dritto a `payLocked`): da una scheda rimasta aperta si
  pagava il prezzo salvato anche se il pulsante ne mostrava un altro. Ora `PAY_CHANGED`.
- Accesso: via HTTP rispondono solo `sign-in/email`, `sign-out` e `get-session`
  (`src/lib/auth-routes.ts`), il resto è 404. Gli endpoint del plugin admin permettevano a un
  amministratore di togliersi il ruolo restando l'unico, cancellare o impersonare utenti. La
  gestione utenti passa dalle server action (`auth.api`): se un giorno il browser deve chiamare un
  altro endpoint di Better Auth, va aggiunto lì.

## 2026-12-05, seconda pubblicazione

Revisione prima della pubblicazione: quattro revisori con metodi diversi, ogni segnalazione
verificata sul codice da un agente giudice; applicate solo quelle confermate.

### Pulizia del codice (nessun cambio di comportamento)

- `server/shipments.ts` diviso in `server/shipments/` (si importa sempre da `@/server/shipments`).
- Divisi card e pannello spedizioni, modulo di accettazione e impostazioni spedizioni; tolti
  duplicati, export inutilizzati e le dipendenze mai importate `react-hook-form` e
  `@hookform/resolvers`.

### Novità per chi usa il CRM

- Tabella `news_seen` (`userId`, `lastSeen`, `seenAt`), migrazione `20261205131143_news_seen`
  (solo `CREATE TABLE`).
- `src/domain/news.ts`: elenco delle uscite, la più recente per prima, con `n` crescente. Le voci
  `adminOnly` sono visibili solo agli amministratori.
- `src/app/(app)/layout.tsx` calcola le novità non lette; `components/news/news-dialog.tsx` le mostra
  una volta. Chiudere in qualsiasi modo vale come letto (se la chiusura non raggiunge il server,
  ricompare al caricamento successivo). La finestra non si apre durante una presa in carico
  (`/w/*/nuova`), sopra un'altra finestra o dove c'è un elemento `data-news-wait` (il banner di
  stampa dopo «Salva e stampa»); su `/novita` segna solo come letto.
- `server/news.ts`: `lastSeen` non torna mai indietro e non supera `LATEST_NEWS`.
- Gli account creati da Impostazioni › Utenti nascono già aggiornati. Quelli creati con
  `scripts/create-user` vedono la finestra al primo accesso.
- E2E: `tests/e2e/global-setup.ts` segna come lette le novità degli utenti di prova, altrimenti la
  finestra coprirebbe le pagine degli altri test; `news.spec.ts` le riapre.
- E2E: la porta si sceglie con `E2E_PORT` (predefinita 3100), per più checkout in parallelo.

### Correzioni

- Spedizioni: `confirmShipment` richiede l'ambiente mostrato sulla scheda (`environment`). Se nel
  frattempo è passato da Prova a Reale (o viceversa) non salva e non paga niente
  (`environmentChanged`).
- Spedizioni: `shipment.pfAccount` ricorda l'account Paccofacile che ha fatto `save` (migrazione
  `*_shipment_account`, solo `ALTER TABLE ADD`). Con un account diverso non si paga e non si chiede
  etichetta o dettaglio (`sameOrigin` / `assertSameOrigin` in `server/shipments/core.ts`); va
  annullata e rifatta. Righe precedenti: `null`, nessun controllo.
- `conditions-editor.tsx`: il contatore usa `useGrouping: "always"`. In `it-IT` server e browser
  possono raggruppare diversamente i numeri di quattro cifre (come già in `lib/format.ts`).
- Test `events.test.ts` sul link del calendario: falliva circa una volta su 16, quando il token
  iniziava per caso con il nonce codificato. Ora controlla che nel database ci siano i soli 16 byte.
- E2E `news.spec`, banner di stampa: dopo il `reload` aspetta l'idratazione (in CI su mobile
  scriveva nel modulo troppo presto).
- E2E `edit.spec` «Assegnatari»: falliva nella suite completa perché `guard.spec` lascia un utente
  di prova attivo e le pratiche nuove vengono assegnate anche a lui. Il test ora tiene solo i due
  utenti iniziali.

## 2026-12-05, prima pubblicazione

### Email ai clienti attive (solo configurazione)

- SMTP configurato nel `.env` di produzione. `check-env` non segnala più la posta; resta
  l'avviso per `GOOGLE_PLACES_API_KEY` assente (scelta voluta: indirizzi scritti a mano).

### Release senza sorgenti (`2ff493f`)

- Il tracciamento di Turbopack copiava 49 file di `src/server` nella release: il percorso composto
  in `labelAbsPath` (`server/shipments.ts`) ora ha `turbopackIgnore`. `scripts/deploy.sh` si ferma
  se `release/src` esiste.
- Un deploy sostituisce la cartella ma non cancella ciò che la release non contiene più: dopo una
  correzione del genere vanno controllati i residui sul server.
- README: decisioni confermate sulle spedizioni (ritiri in «Oggi», email con l'etichetta).

## 2026-12-04

### Spedizioni Paccofacile e indirizzi strutturati (`1ec7305`…`30acd60`)

- Migrazioni `20261204054706_shipping` (tabella `shipment`, `customer.addressParts`,
  `job.quoteShippingCents`) e `20261204192006_quote_shipping_lines`.
- Client tipizzato con trasporto finto (`PACCOFACILE_TRANSPORT=fake`); worker delle etichette ogni
  2 minuti (`SHIPPING_WORKER=off` per spegnerlo).
- Credenziali Paccofacile cifrate nel database con `SECRETS_KEY`, inserite da Impostazioni ›
  Spedizioni.
- Regole di sicurezza sui pagamenti: nessun secondo `buy` dopo un esito incerto, nessun pagamento
  su un prezzo non confermato o su una data di ritiro passata.
- La ricevuta di presa in carico deve stare su una pagina per copia: l'informativa più lunga ha
  richiesto il corpo 7.35 nelle condizioni (`src/pdf/receipt.tsx`, `tests/unit/pdf.test.ts`).

### Riordino di «Da fare» (`96f86d4`)

- Migrazione `20261204053118_clean_selene` (tabella `todo_order`): ordine per utente, trascinamento
  con mouse, dito o tastiera, «Ordine automatico» lo cancella.

## 2026-12-03

### Prima versione (fino a `57f98b2`)

- CRM per recupero dati e riparazioni: pratiche, clienti, preventivi, firme, PDF, calendario,
  notifiche, PWA. Deploy standalone con pm2 e backup: [docs/deploy.md](docs/deploy.md).

## Questioni aperte

- Paccofacile vero mai provato (`save`, `buy`, `label`, dettaglio, civico «SNC», URL di ricarica):
  `grep -rn "TODO(task0)" src`. Servono le chiavi; si parte dall'ambiente di prova.
- Google Places provato solo con il simulato.
- Province sarde: `src/domain/provinces.ts` va confrontato con l'API vera.
- Su una spedizione `creata` il giorno scelto su una scheda vecchia non viene confrontato con quello
  salvato: si prenota quello salvato (riguarda le date, non l'importo). Anche il prezzo al cliente
  impostato dalla scheda vecchia resta salvato quando il pagamento viene rifiutato.
- Righe `shipment` con id Paccofacile e `pfAccount` nullo (possibili solo se create prima della
  migrazione) non hanno il controllo sull'account. Dopo il deploy deve dare 0:
  `select count(*) from shipment where pfShipmentId is not null and pfAccount is null`.
- Etichetta o dettaglio di una spedizione **già pagata** con un altro account: si ritenta in
  silenzio. Serve un messaggio che rimandi all'account usato per pagare, **senza** consigliare di
  rifarla (si pagherebbe due volte).
- Paccofacile vero (task 0): se `save` o il dettaglio restituiscono il prezzo, confrontarlo con
  `costCents` prima di `buy`.
- Pratica annullata mentre si scarica l'etichetta: il PDF viene comunque salvato e inviato
  (`labels.ts` controlla lo stato solo all'ingresso).
