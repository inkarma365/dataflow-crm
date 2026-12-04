# Indirizzi con autocompletamento e spedizioni Paccofacile — design

Data: 2026-12-04. Si aggiunge alla spec `2026-12-01-dataflow-crm-design.md`.

Documenti collegati:
- `2026-12-04-spedizioni-indirizzi-ux.md`: design UX completo, con wireframe, microcopy, stati di errore e accessibilità. È la fonte per tutto ciò che si vede.
- `2026-12-04-google-places-ricerca.md`: ricerca su Google Places (API, costi, termini, mapping), con le fonti.
- Skill `~/.claude/skills/paccofacile-api` e in particolare `references/risposte-verificate.md`: API Paccofacile, con le risposte reali verificate in live il 2026-12-04.

## Context

Molti dispositivi arrivano a Dataflow per corriere e tornano al cliente per corriere. Oggi il CRM registra solo `intakeMode = corriere` e un tracking scritto a mano. L'indirizzo del cliente è una stringa libera, che non basta per prenotare un corriere. Due feature, in quest'ordine:

1. **Indirizzo del cliente strutturato**, raccolto con l'autocompletamento Google Places mentre si digita.
2. **Integrazione Paccofacile**:
   - richiesta di ritiro presso il cliente alla creazione della pratica;
   - spedizione di ritorno a "Pronto";
   - gestione semplice delle spedizioni (etichette, stato, elenco);
   - gestione dei costi.

### Obiettivi
- Prenotare il ritiro con **3 tocchi** in più rispetto alla presa in carico di oggi (Corriere → Salva e richiedi ritiro → Paga e prenota).
- Sapere a colpo d'occhio dove si trova ogni pacco, sia nella pratica sia in un elenco globale.
- Per ogni spedizione: costo reale, prezzo al cliente e margine, visibili solo al team.

### Non-obiettivi
- Contrassegno (decisione dell'utente).
- Fatturazione e incassi: il riaddebito si limita alla voce "di cui spedizione" nel preventivo.
- Spedizioni internazionali extra-UE (dogana) e locker. Il modello dati non le esclude, ma l'interfaccia non le offre.
- Annullamento via API: Paccofacile non lo documenta.
- Tracking evento per evento: Paccofacile non ha un endpoint di tracking.

## Decisioni dell'utente (2026-12-04)
- **Costi decisi pratica per pratica.** Per ogni spedizione l'operatore sceglie Gratis, Al costo o Prezzo libero. Il default si imposta separatamente per ritiro e ritorno.
- **Contrassegno: no.**
- **Assicurazione proposta**, spenta di default, con valore a scelta. Il costo si vede subito nella quotazione.

## Decisioni tecniche

### Google Places
- **Places API (New) via proxy server.** Route handler `/api/places/autocomplete` e `/api/places/details`, protetti da sessione. La chiave `GOOGLE_MAPS_API_KEY` resta solo sul server, con restrizione per IP del server e per API Places (New).
  - Niente Maps JS: nessuna CSP da toccare e nessuno script di terzi nella PWA.
  - L'interfaccia è un combobox shadcn/cmdk.
- **Session token** UUID generato dal client e rigenerato dopo ogni selezione. Il Place Details con field mask `addressComponents,formattedAddress` chiude la sessione. Costo stimato: 0–6 USD/mese, dentro le soglie gratuite.
- **Doppia verifica dell'indirizzo:**
  1. Google fornisce via, civico, CAP, comune e sigla provincia.
  2. Prima di una spedizione, `POST locality/validation` di Paccofacile, con CAP e città, conferma che la località è servita e normalizza `StateOrProvinceCode`.

  Se la sigla di Google non rispetta `^[A-Z]{2}$`, si ricava da una tabella delle province (fallback).
- **Senza chiave Google** l'app funziona con l'inserimento manuale: `deployEnvReport` dà un warning, nessun errore.
- **Salvataggio:** l'indirizzo scelto si può salvare (termini Google). Si salva anche `placeId`, non lat/lng.

### Modello dati (solo `ADD COLUMN` nullable e `CREATE TABLE`: il rollback del codice resta sicuro, vedi `docs/deploy.md`)

- `customer.addressParts` è una colonna json `AddressParts | null`:
  ```ts
  type AddressParts = {
    street: string; number: string | null; kmNumber: string | null;
    postalCode: string; city: string; province: string; country: string; // ISO2, default "IT"
    intercom: string | null; notes: string | null;
    source: "google" | "manuale"; placeId: string | null; verifiedAt: number | null;
  }
  ```
  `customer.address` resta e diventa la forma formattata (`formatAddress(parts)`), scritta dal server a ogni salvataggio. Ricevuta, firma e scheda cliente continuano a leggerla senza modifiche. I clienti esistenti hanno `addressParts = null`: l'indirizzo libero si mostra come "Da completare" quando serve spedire.
- `job.quoteShippingCents` è un intero nullable: la parte del totale del preventivo dovuta alle spedizioni (vedi UX §6.2).
- Nuova tabella `shipment`:

  | Colonna | Tipo | Note |
  |---|---|---|
  | `id` | text PK | UUID; inviato a Paccofacile come `additional_information.reference` per la riconciliazione manuale |
  | `jobId` | text FK → job | |
  | `direction` | enum `ritiro` \| `ritorno` | ritiro = cliente → laboratorio |
  | `status` | enum `bozza` \| `creata` \| `pagata` \| `etichetta_pronta` \| `consegnata` \| `errore` \| `annullata` | "In viaggio" è **derivato**: `etichetta_pronta` + data di ritiro passata + tracking presente |
  | `environment` | enum `sandbox` \| `live` | in quale ambiente è stata creata |
  | `pfShipmentId` | integer nullable | id Paccofacile dopo `save` |
  | `serviceId`, `carrier`, `serviceName` | | servizio scelto |
  | `pickupDate` (text `yyyy-mm-dd`), `pickupRange` (`AM`\|`PM`) | | |
  | `sender`, `recipient` | json `ShipmentParty` | **snapshot** di indirizzo e contatti al momento della richiesta |
  | `parcels` | json `Parcel[]` | |
  | `insuranceCents` | integer nullable | valore assicurato |
  | `costCents` | integer nullable | `price_total.amount` del servizio scelto, IVA inclusa; si fissa all'acquisto |
  | `pricingMode` | enum `gratis` \| `costo` \| `libero` | |
  | `customerPriceCents` | integer | 0 con gratis; uguale a `costCents` con costo; libero con libero |
  | `quoteSnapshot` | json | il `services_available[i]` scelto, per audit |
  | `trackingNumbers` | json `string[]` | |
  | `printerRequired` | boolean | da `printer_required`: il cliente deve stampare l'etichetta |
  | `labelFiles` | json `{kind, path}[]` | PDF salvati in `${DATA_DIR}/uploads/<jobId>/spedizioni/` |
  | `labelAttempts`, `labelNextAttemptAt` | | attesa dell'etichetta |
  | `lastError` | text nullable | messaggio già in italiano |
  | `saveStartedAt`, `buyStartedAt` | timestamp nullable | marcatori persistenti contro i doppi `save`/`buy` dopo un crash |
  | `customerNotifiedAt`, `customerLabelSentAt`, `labelPurgedAt` | timestamp nullable | email inviate una volta sola; retention delle etichette |
  | `createdById`, `createdAt`, `updatedAt`, `purchasedAt`, `deliveredAt` | | |

  Indici: `(jobId)`, `(status, labelNextAttemptAt)`.
- **Credenziali** in una riga `setting` separata, `shippingSecrets` = `{accountNumber, tokenEnc, apiKeyEnc}`, **fuori dal tipo `Settings`**: `getSettings` non la restituisce mai. Sono cifrate con `encryptSecret`, AAD = `"shipping.token"` / `"shipping.apiKey"`, e il browser riceve solo le ultime 4 cifre.
- **Impostazioni**, nuova chiave `shipping` (patch strict in `settings.ts`):
  - `environment`;
  - `lab: ShipmentParty`;
  - `parcelPresets` per tipo di dispositivo;
  - `preferredServiceId`;
  - `defaultPricing {ritiro, ritorno}`;
  - `billing {type: 1|2, date: 1|2}`;
  - `shippingTemplates` per le email.

### Client Paccofacile (`src/server/paccofacile/`)
- `createPaccofacileClient(config, transport = fetch)` con metodi tipizzati:
  - `credit`, `account`, `carriers`;
  - `validateLocality`, `quote`, `save`, `buy`, `label`, `detail`.
- Ogni risposta passa da `parseEnvelope`, che controlla sia l'HTTP sia `header.status`.
- `messages` può essere una stringa, un array di codici, un oggetto annidato o `{errors}`. Viene appiattito in una lista di messaggi e mappato su `PaccofacileError {kind: "validazione"|"credenziali"|"credito"|"rete"|"server", messages}`.
- Le server action lo convertono in `UserError` con testi italiani (UX §12.5).
- Gli importi arrivano come stringa e passano da `toCents()`, senza mai usare float per i soldi. Timeout: 20 s.
- **Iniezione:** `Deps` riceve `shipping: () => PaccofacileClient | null` (null = non configurato).
  - In test e in e2e: `PACCOFACILE_TRANSPORT=fake` usa un client finto deterministico. Segue il modello di `MAIL_TRANSPORT=outbox`.
  - Allo stesso modo `PLACES_TRANSPORT=fake` per Google.

### Flusso di acquisto (idempotente)
0. **`quotePreviewAction`** (dall'intake, prima che la pratica esista): il body di `quote` contiene solo località e colli, nessun dato personale.
1. **`quoteShipment`**: calcola la quotazione da bozza, collo, assicurazione e indirizzi senza salvare nulla. Restituisce `services_available` già ordinato per prezzo. Con l'assicurazione accesa restano solo i corrieri che la supportano.
2. **`confirmShipment(shipmentId, choice)`**:
   1. Prende un lock in memoria per id: un solo processo pm2, come l'idempotenza dell'intake. Ricontrolla lo stato in transazione (deve essere `bozza` o `creata`). Il doppio clic risponde "Richiesta già in corso".
   2. Verifica il credito con `credit`. Se è insufficiente: `save` sì, `buy` no → `creata` ("Da pagare").
   3. Esegue `save` e `buy` con marcatori persistenti, committati prima di ogni chiamata, senza transazioni aperte durante le HTTP:
      - `saveStartedAt` → `save` → `pfShipmentId`;
      - `buyStartedAt` → `buy` (con `billing` dalle impostazioni) → `purchasedAt`.

      Un marcatore rimasto senza esito dopo un crash porta la spedizione a `errore` ("Verifica su Paccofacile" o "Pagamento da verificare"). Non si ritenta mai un `buy` in automatico.
   4. Se lo switch "Invia email al cliente" è acceso (lo è di default), l'email "Ritiro prenotato" parte subito.
   5. Prova subito `label`: se è pronta → `etichetta_pronta`, altrimenti `pagata`.
3. **Errori:**
   - Se `save` fallisce: `bozza` con `lastError`.
   - Se `buy` fallisce: `creata` con `lastError`. "Paga" richiama solo `buy`, non un nuovo `save`.
   - Una spedizione con `pfShipmentId` non rifà mai `save`.
4. **Etichetta:**
   - in background, un timer in-process avviato da `instrumentation.ts` ogni 2 minuti, con backoff 1, 2, 5, 10, 30 min, ritenta `label` per le spedizioni `pagata`;
   - lo stesso succede a ogni apertura della card;
   - quando arriva, legge anche `detail` per i `tracking_numbers`;
   - per un ritiro con `printerRequired` invia l'email "Ecco l'etichetta" con l'allegato, una volta sola;
   - per un ritorno, al primo tracking invia l'email "In viaggio verso di te";
   - salta le pratiche annullate;
   - cancella i PDF delle etichette 90 giorni dopo la consegna o l'annullamento.

   Il timer serve perché quell'email non può aspettare che qualcuno apra la pratica.
5. **`consegnata`:**
   - ritiro: un tocco su "Pacco arrivato", proposto anche quando la pratica passa a "In diagnosi" o oltre;
   - ritorno: automatica quando la pratica passa a "Riconsegnato", tramite l'hook `inTransaction` di `changeStatus`.
6. **Annullamento:** prima di `save` si annulla e basta. Dopo, si segna annullata localmente e si rimanda al sito Paccofacile per il rimborso.
7. Ogni passaggio scrive una **nota di sistema** nella timeline (pattern `event-cleanup.ts`), per esempio "Ritiro prenotato: GLS, 09/12 mattina, costo 6,79 €, al cliente gratis".

### Costi
- **Per spedizione:** si salvano costo reale, prezzo al cliente e modalità. Il margine (prezzo − costo) si calcola, non si salva.
- **Preventivo:** `quoteAmountCents` resta il totale approvato dal cliente; `quoteShippingCents` è la quota spedizioni, mostrata come "di cui spedizione".
  - La stima del ritorno si calcola dalla quotazione del corriere preferito, o del più economico, con il collo dell'andata (UX §6.2).
  - Nel template preventivo c'è il nuovo placeholder `{{spedizione}}`.
- **Elenco `/spedizioni`:**
  - riepilogo del mese con costi totali, addebitato ai clienti, margine e credito residuo;
  - filtro per mese ed esportazione CSV, utile per controllare la fattura mensile di Paccofacile.
- **Credito:** l'indicatore sta nell'elenco e nel foglio. Il bottone d'acquisto riporta sempre la cifra. Con credito insufficiente compaiono "Salva e paga dopo" e il link di ricarica.

### Pagina pubblica ed email
- `/s/[token]` mostra, tramite `PublicJob.shipments` (whitelist esplicita):
  - direzione, corriere, data e fascia di ritiro, rotta, link di tracking del corriere;
  - nel preventivo, "di cui spedizione".

  Mai costo, margine, etichetta o indirizzo del laboratorio oltre a quello già pubblico dell'azienda.
- **Email:**
  - "Ritiro prenotato": data, fascia, istruzioni d'imballo ed etichetta allegata se `printerRequired`;
  - "Pacco in viaggio verso di te": corriere e tracking.

  I template sono modificabili in Impostazioni › Messaggi, con i placeholder `{{corriere}}`, `{{data_ritiro}}`, `{{fascia}}`, `{{tracking}}`, `{{link_tracking}}`.
- **Link di tracking per corriere:** sono in una tabella in `src/domain/tracking-links.ts`, da verificare corriere per corriere. Se manca, si mostra solo il numero.

## Sicurezza e privacy
- Il testo privacy delle condizioni (`PRIVACY` in `defaults.ts`) va aggiornato. Deve citare Paccofacile e i corrieri come destinatari dei dati di spedizione e Google per la verifica dell'indirizzo. Va fatto rivedere al legale insieme al resto delle condizioni.
- Le credenziali Paccofacile sono cifrate a riposo e non tornano mai al browser. Non compaiono nei log: il client registra solo metodo, path, status e durata.
- Tutte le action e le route richiedono `requireUser`; le impostazioni `requireAdmin`.
- Il proxy Places è protetto da sessione. Le GET `/api/places/*` senza cookie devono ricevere 401 JSON invece del redirect: si estende `answersUnauthorizedJson`. Il proxy ha un rate limit semplice in memoria (30 richieste/10 s per utente) contro i loop del client.
- Per il passaggio da sandbox a live c'è un `AlertDialog` di conferma e il badge "Prova" in sandbox. Ogni spedizione registra il suo `environment`.
- Le etichette vengono servite da `/api/spedizioni/[id]/etichetta` con sessione. Non sono mai pubbliche: al cliente l'etichetta arriva solo via email.

## Rischi e verifiche preliminari (Task 0 del piano)
1. **Risposte di `save`, `buy`, `label` e `detail` mai osservate.** Servono chiavi **sandbox** da Paccofacile (preferibile) oppure una ricarica minima e una spedizione reale di prova. Le risposte vanno annotate in `risposte-verificate.md` prima di scrivere il client.
2. **Sigla della provincia da Google:** va verificata con 15–20 indirizzi reali (frazioni, Roma/Milano, senza civico, civico con lettera).
3. **Date di ritiro:** bisogna capire se `save` accetta una data diversa da `first_date`, perché l'interfaccia propone 5 giorni lavorativi.
4. **Civico assente ("SNC"):** va verificato se `save` lo accetta.
5. **Duplicati:** se la rete cade dopo un `save` riuscito, non c'è un endpoint per cercare per `reference`. La spedizione resta `bozza` con l'avviso "Verifica su Paccofacile prima di riprovare" invece di ritentare in automatico.

## Decisioni prese (2026-12-04, l'utente accetta le proposte)
1. La voce "di cui spedizione" nel preventivo è **visibile al cliente**.
2. I preset dei colli sono quelli iniziali di UX §9, modificabili in Impostazioni.
3. L'etichetta del ritiro arriva al cliente **solo via email**: non si scarica dalla pagina pubblica.
4. La data di ritiro è la prima utile, preselezionata, con "Cambia data" sui 5 giorni lavorativi successivi.
5. Spedizioni sta nel menu e nella sidebar, non come quinta voce della barra mobile. I ritiri del giorno compaiono in "Oggi".

## Ambito della prima consegna (2026-12-04)
- **Si fa ora:** l'integrazione Paccofacile completa, cioè i Task 1 e 3–14 del piano.
- **Indirizzo:** strutturato ma **solo con inserimento manuale**, perché Google Places è rimandato. `AddressField` ha già il punto di aggancio per l'autocompletamento (Task 2 e la parte Google del Task 4).
- **Rimandati a dopo:**
  - Task 0, la prova con l'API reale;
  - i nuovi test e2e;
  - il Task 15, documentazione e deploy.
- **Fino al Task 0** le risposte di `save`, `buy`, `label` e `detail` si leggono in modo difensivo, con commenti `TODO(task0)`.
