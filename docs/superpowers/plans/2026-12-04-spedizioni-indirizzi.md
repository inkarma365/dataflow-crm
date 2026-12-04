# Indirizzi con autocompletamento e spedizioni Paccofacile — piano di implementazione

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Per tutto ciò che riguarda l'API Paccofacile usa la skill `paccofacile-api`.

**Goal:**
- Indirizzo cliente strutturato, con autocompletamento Google Places.
- Integrazione completa con Paccofacile:
  - ritiro alla presa in carico e spedizione di ritorno a "Pronto";
  - etichette, stato, elenco globale;
  - costi decisi spedizione per spedizione e voce "di cui spedizione" nel preventivo.

**Architecture:** Stessa architettura del CRM:
- dominio puro in `src/domain/*`;
- servizi `fn(db, input, deps)` in `src/server/*`;
- server action con `requireUser`/`requireAdmin`.

Due novità:
- i client HTTP esterni (Google Places, Paccofacile) sono iniettati via `Deps`, con trasporti finti per test ed e2e (`PLACES_TRANSPORT=fake`, `PACCOFACILE_TRANSPORT=fake`, come `MAIL_TRANSPORT=outbox`);
- un piccolo timer in-process in `instrumentation.ts` ritenta il download delle etichette.

**Spec:**
- `docs/superpowers/specs/2026-12-04-spedizioni-indirizzi-design.md` (decisioni tecniche);
- `docs/superpowers/specs/2026-12-04-spedizioni-indirizzi-ux.md` (wireframe, microcopy, errori, a11y: **fonte di verità per la UI**; i riferimenti "UX §n" puntano qui);
- `docs/superpowers/specs/2026-12-04-google-places-ricerca.md`.

## Global Constraints
- Restano valide tutte le Global Constraints di `2026-12-01-dataflow-crm.md`: italiano, centesimi, Europe/Rome, niente dipendenze native, shadcn, ctx7, mobile-first 375 px, touch ≥ 44 px, commit piccoli con `Co-Authored-By`.
- `AGENTS.md`: prima di scrivere codice Next leggi `node_modules/next/dist/docs/`.
- **Migrazioni solo additive**: `CREATE TABLE`, `ADD COLUMN` nullable o con default. Mai `DROP` o `ALTER` distruttivi: il rollback del codice deve continuare a girare sul DB migrato.
- **Soldi:** gli importi Paccofacile arrivano come stringhe (`"6.79"`). Si convertono con `toCents()` (parse decimale su stringa, niente `parseFloat` × 100) e si salvano in centesimi.
- **Mai nelle pagine pubbliche o nelle email:** costo reale, margine, credenziali, indirizzo del laboratorio diverso da quello già pubblico in `company`, PDF dell'etichetta (questo solo come allegato all'email del cliente interessato).
- **Mai nei log:** token, api key, corpo delle richieste con dati personali. Log ammessi: metodo, path, status, durata, `notification.code`.
- In sviluppo e test si usa **sempre** il trasporto finto o la sandbox. Il client rifiuta `live` se `NODE_ENV !== "production"`, a meno che non sia impostato `PACCOFACILE_ALLOW_LIVE_IN_DEV=1`.
- Le chiamate a Paccofacile e Google partono solo dal server.

## Review Focus
1. **Doppio tocco su "Paga e prenota"** (o due schede aperte): deve esserci un solo `save` e un solo `buy`. Test in Task 8.
2. **`save` riuscito e `buy` fallito** (credito o rete): la spedizione resta "Da pagare" con `pfShipmentId`, e "Paga" non rifà `save`. Test in Task 8.
3. **Etichetta non pronta per 30 minuti**: nessuno stato di errore, ritenta con backoff. Quando arriva, l'email al cliente con l'allegato parte una volta sola. Test in Task 8.
4. **Indirizzi Google strani**: senza civico, frazione, CAP generico, sigla provincia mancante o in forma lunga. I campi restano correggibili e la sigla viene normalizzata. Test in Task 1.
5. **Pagina pubblica ed email**: non compaiono mai costo, margine o credenziali, e il "di cui spedizione" è coerente con il totale. Test in Task 12 e Task 14.

---

## File Structure (nuovi file principali)

```
src/domain/address.ts            AddressParts, formatAddress, validateForShipping, provinceFromName
src/domain/provinces.ts          tabella sigle province italiane (nome → sigla)
src/domain/places-mapping.ts     componenti Google → AddressParts
src/domain/shipping.ts           stati, derivazione "in viaggio", pricing, preset colli, payload builder
src/domain/tracking-links.ts     corriere → URL di tracking
src/server/places.ts             client Places (New) + fake
src/server/paccofacile/client.ts client tipizzato + parseEnvelope + errori
src/server/paccofacile/fake.ts   client finto deterministico
src/server/shipments.ts          quote, draft, confirm, pay, refreshLabel, markDelivered, cancel
src/server/shipping-worker.ts    timer etichette
src/server/shipping-settings.ts  lettura/scrittura credenziali cifrate
src/app/api/places/{autocomplete,details}/route.ts
src/app/api/spedizioni/[id]/etichetta/route.ts
src/app/(app)/spedizioni/page.tsx (+ actions.ts)
src/app/(app)/impostazioni/spedizioni/page.tsx
src/components/address/*         AddressField, AddressSummary, GoogleAttribution
src/components/shipping/*        ShipmentSheet, CarrierList, ParcelEditor, PricingPicker, InsuranceField,
                                 ShipmentRoute, ShipmentStatusBadge, LabelStatus, CreditIndicator, ShipmentsList
src/components/job/shipments-card.tsx
src/components/intake/pickup-block.tsx
src/components/public/shipment-panel.tsx
```

---

### Task 0: Verifiche preliminari (bloccante per Task 5 e Task 8)

**Prerequisiti dell'utente:**
- chiave Google Cloud con Places API (New) abilitata e fatturazione attiva;
- chiavi **sandbox** Paccofacile, oppure il permesso di fare una spedizione reale di prova con una ricarica minima;
- risposte alle decisioni aperte della spec.

- [ ] **Step 1 — Paccofacile:** con lo script della skill (`scripts/paccofacile.py`) esegui `quote` → `save` → `buy` → `label` → `detail` su una spedizione di prova. Annota in `~/.claude/skills/paccofacile-api/references/risposte-verificate.md`:
  - la forma reale delle risposte di `save` (dove sta lo `shipment_id`), `buy`, `label` (array o oggetto, `label` e `format`) e `detail` (stato? `tracking_numbers`);
  - se `save` accetta una `pickup_date` diversa da `first_date`;
  - se accetta il civico "SNC";
  - i tempi reali di disponibilità dell'etichetta;
  - l'errore di `buy` con credito insufficiente.
- [ ] **Step 2 — Google:** con la chiave, chiama `places:autocomplete` + Place Details per 15–20 indirizzi reali: Ferrara centro, una frazione, Roma e Milano su vie lunghe, senza civico, civico `12/A`, una località piccola. Salva le risposte, ripulite dai dati personali, come fixture in `tests/fixtures/places/*.json`. Annota come arriva `administrative_area_level_2.shortText`.
- [ ] **Step 3:** Aggiorna la spec, sezione "Rischi", con gli esiti. Commit `docs: paccofacile and places spike results`.

### Task 1: Dominio indirizzo

**Files:**
- Create: `src/domain/address.ts`, `src/domain/provinces.ts`, `src/domain/places-mapping.ts`, `tests/unit/address.test.ts`, `tests/unit/places-mapping.test.ts`

**Interfaces:**
- `AddressParts` (vedi spec).
- `formatAddress(p): string`, con esempio `"Corso della Giovecca 47/4, 44121 Ferrara (FE)"`. Per l'estero il formato è `", <CAP> <Città>, <Paese>"`.
- `addressPartsSchema` (zod, condiviso client/server). Limiti Paccofacile:
  - città max 30 caratteri;
  - indirizzo max 80;
  - civico max 5 cifre;
  - CAP max 15;
  - nome max 50;
  - telefono max 15.
- `validateForShipping(party: ShipmentParty): FieldErrors`. Richiede:
  - via, CAP, città, sigla provincia e paese;
  - il civico **o** `kmNumber`; "SNC" è accettato in base all'esito del Task 0;
  - **nome sul pacco e telefono**, che il `save` di Paccofacile richiede (verificato).

  Email consigliata. Un cliente può avere solo l'email (`customerInput`), quindi il foglio spedizione chiede il telefono mancante prima di quotare, non dopo la scelta del corriere.
- `ShipmentParty = AddressParts & { name: string; phone: string; email: string | null }`.
- `provinceCode(input): string | null`:
  - accetta una sigla valida;
  - accetta un nome ("Latina", "Città metropolitana di Milano", "Provincia di Ferrara", "Bolzano/Bozen");
  - altrimenti restituisce null.
- `placeToAddressParts(details): { parts: AddressParts, missing: ("number"|"postalCode"|"province")[] }`:
  - città da `administrative_area_level_3`, con fallback su `locality`;
  - la frazione (`locality` ≠ comune) va in `notes`.

- [ ] **Step 1:** Scrivi prima i test:
  - tutti gli esempi sopra;
  - i casi limite della ricerca (§3), usando le fixture del Task 0;
  - nessun civico → `missing` contiene `number`;
  - CAP generico → si tiene ma viene segnalato;
  - sigla in forma lunga → normalizzata.

  I test devono fallire.
- [ ] **Step 2:** Implementa. Commit `feat(address): structured address domain and Google mapping`.

### Task 2: Proxy Google Places

**Files:**
- Create: `src/server/places.ts`, `src/app/api/places/autocomplete/route.ts`, `src/app/api/places/details/route.ts`, `tests/unit/places.test.ts`
- Modify: `src/lib/public-paths.ts`, `src/server/deps.ts` (`places: PlacesClient | null`), `src/lib/deploy-env.ts` (warning "Autocompletamento indirizzi spento"), `.env.example` (`GOOGLE_MAPS_API_KEY`, `PLACES_TRANSPORT`), `tests/helpers/deps.ts`

**Interfaces:**
- `PlacesClient.autocomplete({input, sessionToken}) → {placeId, main, secondary}[]`
  - `includedRegionCodes:["it"]`, `languageCode:"it"`, `includedPrimaryTypes` per indirizzi;
  - `locationBias` sul laboratorio.
- `PlacesClient.details({placeId, sessionToken}) → PlaceDetails`, con field mask `addressComponents,formattedAddress`.
- `GET /api/places/autocomplete?q=&s=` e `GET /api/places/details?id=&s=`:
  - richiedono sessione. Oggi il proxy risponde 401 JSON solo alle richieste non-GET (`answersUnauthorizedJson`, `src/lib/public-paths.ts:30`), mentre le GET vengono reindirizzate a `/login`. Estendi `answersUnauthorizedJson` alle GET sotto `/api/places/` e `/api/spedizioni/quote`, così la fetch del combobox riceve 401 e non una pagina HTML;
  - input da 3 a 120 caratteri;
  - rate limit in memoria di 30 richieste ogni 10 s per utente;
  - `503 {disabled:true}` se manca la chiave.
- Il fake restituisce suggerimenti dalle fixture del Task 0.

- [ ] **Step 1:** Scrivi i test (con il fake):
  - mapping della risposta;
  - rate limit;
  - chiave mancante → `disabled`;
  - GET senza cookie → 401 JSON, con un test su `answersUnauthorizedJson`;
  - errore Google → messaggio italiano "Ricerca indirizzi non disponibile. Inseriscilo a mano.".
- [ ] **Step 2:** Implementa. Verifica l'API di route handler di Next 16 in `node_modules/next/dist/docs/`. Commit `feat(places): server proxy for Places API (New)`.

### Task 3: Schema e migrazione

**Files:**
- Modify: `src/db/schema.ts`, `src/domain/defaults.ts` (`shipping` di default, preset colli UX §9; testo `PRIVACY` che cita Paccofacile e i corrieri come destinatari dei dati di spedizione e Google per la verifica dell'indirizzo, da far rivedere al legale come il resto delle condizioni), `src/server/settings.ts` (patch strict `shipping`, esclusione di `shippingSecrets`)
- Create: `drizzle/<timestamp>_shipping/` con `npm run db:generate`, `tests/unit/shipping-schema.test.ts`

**Contenuto:**
- `customer.addressParts` (json);
- `job.quoteShippingCents` (integer nullable);
- tabella `shipment` (spec, "Modello dati") con indici, più `saveStartedAt`, `buyStartedAt`, `customerNotifiedAt`, `customerLabelSentAt` e `labelPurgedAt`;
- credenziali in una riga `setting` separata (`shippingSecrets`), **fuori** dal tipo `Settings`: `getSettings` non le restituisce mai. Sono lette solo da `src/server/shipping-settings.ts`.

- [ ] **Step 1:** Il test verifica che la migrazione contenga solo `CREATE`/`ADD COLUMN` (leggendo il file SQL generato). Verifica anche l'insert e la rilettura di uno `shipment` con json annidati.
- [ ] **Step 2:** Genera la migrazione, controlla l'SQL a mano e implementa i default. Commit `feat(db): shipment table, structured customer address`.

### Task 4: AddressField nel cliente e nell'intake

**Files:**
- Create: `src/components/address/address-field.tsx`, `address-summary.tsx`, `google-attribution.tsx` (+ logo SVG in `public/`)
- Modify:
  - `src/components/intake/customer-picker.tsx` (`NewCustomerForm`: indirizzo opzionale; obbligatorio solo se ingresso = corriere, come da UX §2.5);
  - `src/components/customer/customer-edit-dialog.tsx`;
  - `src/server/customers.ts` (`customerInput` + `addressParts`, `toRow` scrive `address = formatAddress(parts)`);
  - `src/domain/customer-form.ts`;
  - `src/domain/intake.ts` + `src/server/intake.ts` (`CustomerOption` include `addressParts` e `addressText`);
  - `src/app/(app)/clienti/[id]/actions.ts` (whitelist);
  - scheda cliente (`AddressSummary`).

**Comportamento:** UX §2.

- [ ] **Step 1:** Unit test:
  - `customerInput` accetta `addressParts` validi;
  - rifiuta campi oltre i limiti;
  - il server riscrive `address` formattato;
  - un cliente esistente con solo `address` resta leggibile.
- [ ] **Step 2:** E2E (`PLACES_TRANSPORT=fake`):
  1. digito "giovecca 47" → suggerimento;
  2. selezione → campi compilati e badge "Verificato";
  3. civico mancante → il campo civico si apre con il focus;
  4. inserimento manuale senza Google;
  5. a11y con axe.
- [ ] **Step 3:** Implementa. Aggiungi i componenti shadcn mancanti con `npx shadcn@latest add`. Commit `feat(address): Google autocomplete field for customers`.

### Task 5: Client Paccofacile

**Files:**
- Create: `src/server/paccofacile/client.ts`, `errors.ts`, `fake.ts`, `types.ts`, `src/domain/money.ts` (`toCents(str)`), `tests/unit/paccofacile-client.test.ts`
- Modify: `src/server/deps.ts` (`shipping: (db) => PaccofacileClient | null`), `tests/helpers/deps.ts`, `.env.example` (`PACCOFACILE_TRANSPORT`, `PACCOFACILE_ALLOW_LIVE_IN_DEV`)

**Interfaces:**
- `createPaccofacileClient({environment, accountNumber, token, apiKey}, transport = fetch)`
- Metodi: `account`, `credit`, `carriers`, `validateLocality`, `quote`, `save`, `buy`, `label`, `detail`.
- Body e risposte tipizzati secondo la skill (`references/*.md` e `risposte-verificate.md`).
- `parseEnvelope` controlla sia l'HTTP sia `header.status`, e appiattisce `messages` in tutte e 4 le forme osservate.
- `PaccofacileError.kind` vale `validazione`, `credenziali` (500 con `messages: []` su account o credit), `credito`, `rete` (timeout di 20 s o fetch fallita) oppure `server`.
- Con `PACCOFACILE_TRANSPORT=fake` il client risulta **sempre configurato**, anche senza credenziali in impostazioni, così l'e2e non deve seminare nulla. In produzione `deployEnvReport` dà **errore**, non warning, se un trasporto `fake` è attivo.
- Gestisci 429 e 503 con un solo retry dopo 2 s per le chiamate di sola lettura (`quote`, `credit`, `carriers`, `label`, `detail`), **mai** per `save` e `buy`. `quote` ha una cache in memoria di 60 s per hash del body.
- Il fake ha stato in memoria: credito configurabile, `save`/`buy` contati, etichetta pronta dopo N tentativi e risposte prese dalle fixture reali del Task 0.

- [ ] **Step 1:** Test con transport finto:
  - le 4 forme di errore osservate in `risposte-verificate.md` §1;
  - la quote reale (fixture) parsata in centesimi, ordinata, con gli accessori;
  - gli header corretti;
  - nessun segreto nei log (spy su `console`);
  - `live` rifiutato in dev.
- [ ] **Step 2:** Implementa. Commit `feat(shipping): typed Paccofacile client with fake transport`.

### Task 6: Impostazioni › Spedizioni

**Files:**
- Create: `src/app/(app)/impostazioni/spedizioni/page.tsx`, `src/components/settings/shipping-settings-form.tsx`, `parcel-presets-editor.tsx`, `secret-field.tsx` (generalizza `temp-password-field`), `src/server/shipping-settings.ts`, `src/components/shipping/credit-indicator.tsx`, `tests/unit/shipping-settings.test.ts`, `tests/e2e/shipping-settings.spec.ts`
- Modify: `src/components/settings/settings-nav.tsx` (voce "Spedizioni", icona `Truck`), `src/app/(app)/impostazioni/actions.ts`, `src/domain/settings-validation.ts`

**Comportamento:** UX §9.
- Le credenziali sono cifrate. Al browser arrivano solo le ultime 4 cifre, e "Sostituisci" non rimanda mai indietro il valore precedente.
- "Verifica collegamento" (account + credito) mostra l'esito e mappa il 500 dell'ambiente sbagliato.
- Il passaggio a Reale passa da un `AlertDialog`.
- Indirizzo del laboratorio con `AddressField` e "Usa i dati di Azienda".
- Corriere preferito letto da `carriers` (nazionali, `dove = 1`).
- Documento d'acquisto obbligatorio prima del primo acquisto in Reale.

- [ ] **Step 1:** Test:
  - il round-trip di cifratura;
  - l'action non restituisce mai i segreti;
  - l'operatore non admin riceve 403;
  - `deps.shipping(db)` → null se non configurato;
  - `getSettings` non contiene mai `shippingSecrets`.
- [ ] **Step 2:** Implementa. Commit `feat(settings): shipping section with encrypted Paccofacile credentials`.

### Task 7: Dominio spedizioni

**Files:**
- Create: `src/domain/shipping.ts`, `src/domain/tracking-links.ts`, `tests/unit/shipping-domain.test.ts`

**Interfaces:**
- `SHIPMENT_STATUSES` con etichette e tinte (UX §5.3).
- `displayStatus(s, now)` deriva "In viaggio": `etichetta_pronta` + `pickupDate` < oggi (Europe/Rome) + tracking presente.
- `nextAction(s)`.
- `parcelsForJob(devices, presets)` usa il preset per tipo, scala con i dischi per i `multiDisk` e si limita a 1 collo per pratica (multi-collo solo dall'editor).
- `buildQuoteBody({direction, customer, lab, parcels, insuranceCents})` e `buildSaveBody(...)`:
  - ritiro: mittente = cliente, destinatario = laboratorio; ritorno: l'inverso;
  - `accessory_assurance_amount` per collo e `amount_total` con `service_id 7`, con la somma esatta;
  - `additional_information.reference = shipment.id`.
- `customerPrice(mode, costCents, freeCents)` e `margin(...)`.
- `rankServices(services, preferredId)` mantiene l'ordine per prezzo e assegna un'etichetta per riga: Preferito, Più economico oppure Ritiro prima.
- `trackingUrl(carrier, number) | null`.

- [ ] **Step 1:** Test per ogni funzione. In particolare:
  - somma dell'assicurazione su più colli;
  - inversione mittente/destinatario;
  - "In viaggio" a cavallo di mezzanotte (Europe/Rome);
  - pricing con prezzo libero minore del costo (margine negativo mostrato, non bloccato).
- [ ] **Step 2:** Implementa. Commit `feat(shipping): pure shipping domain`.

### Task 8: Servizi spedizioni e worker etichette

**Files:**
- Create: `src/server/shipments.ts`, `src/server/shipping-worker.ts`, `src/app/api/spedizioni/[id]/etichetta/route.ts`, `tests/unit/shipments.test.ts`
- Modify: `src/instrumentation.ts` (avvia il worker solo in runtime nodejs e se `SHIPPING_WORKER !== "off"`; `playwright.config.ts` lo imposta a `off`, e l'e2e fa avanzare le etichette con "Riprova ora"), `src/domain/defaults.ts` + `src/domain/templates.ts` (template "Ritiro prenotato", "Ecco l'etichetta", "In viaggio verso di te" e placeholder `{{corriere}}`, `{{data_ritiro}}`, `{{fascia}}`, `{{tracking}}`, `{{link_tracking}}`, solo sostituzione semplice come i placeholder esistenti, niente blocchi condizionali), `src/server/status.ts` (hook: a `riconsegnato` la spedizione di ritorno `etichetta_pronta` diventa `consegnata`), `src/server/job-page.ts` (`shipments` in `JobPageData`) (il mailer supporta già gli allegati: `deps.ts:13`)

**Interfaces:**
- `quoteShipment(db, {jobId, direction, parcels, insuranceCents}, deps)`: valida gli indirizzi (`validateForShipping` + `validateLocality`) e chiama `quote`.
- `createDraft(...)` → `shipment` in stato `bozza`.
- `confirmShipment(db, {shipmentId, serviceId, pickupDate, pickupRange, pricingMode, customerPriceCents}, deps)` segue l'algoritmo della spec, "Flusso di acquisto":
  - lock in memoria su `globalThis`: instrumentation e route sono bundle separati, quindi una variabile di modulo non basta;
  - ricontrollo dello stato;
  - controllo del credito;
  - **marcatori persistenti** scritti e committati prima di ogni chiamata esterna: `saveStartedAt` → `save` → `pfShipmentId`; `buyStartedAt` → `buy` → `purchasedAt`. node:sqlite è sincrono, quindi nessuna transazione resta aperta durante le chiamate HTTP.
  - Ripresa dopo un crash o un `pm2 reload`:
    - `saveStartedAt` presente senza `pfShipmentId` → stato `errore` con "Verifica su Paccofacile prima di riprovare". Non c'è un endpoint per cercare per `reference`.
    - `buyStartedAt` presente senza `purchasedAt` → `errore` con "Pagamento da verificare"; `buy` **non** si ritenta mai da solo. Se il Task 0 mostra che `detail` espone lo stato di pagamento, si usa `detail` per chiudere il dubbio.
  - Primo tentativo di `label`.
  - Se l'operatore lascia attivo lo switch "Invia email al cliente", acceso di default, l'email **"Ritiro prenotato"** (data, fascia, istruzioni d'imballo) parte **subito all'acquisto**, con o senza `printerRequired`, e imposta `customerNotifiedAt`.
- `payShipment(db, id, deps)` esegue solo `buy`, per lo stato `creata`.
- `refreshLabel(db, id, deps)`:
  - scarica i PDF in `uploads/<jobId>/spedizioni/`;
  - legge `detail` per il tracking;
  - imposta lo stato `etichetta_pronta`;
  - se `direction = ritiro` e `printerRequired`, invia l'email "Ecco l'etichetta" con l'allegato, al massimo una volta (colonna `customerLabelSentAt`);
  - se `direction = ritorno` e arriva il primo tracking, invia l'email "In viaggio verso di te" una volta sola. È l'unico punto di invio, perché "In viaggio" è uno stato derivato.
- `markDelivered`, `cancelShipment` (UX §5.4).
- Ogni passaggio scrive una nota di sistema nella timeline.
- Worker:
  - `setInterval` ogni 2 minuti;
  - prende le spedizioni `pagata` con `labelNextAttemptAt <= now`;
  - backoff 1, 2, 5, 10, 30, 30… minuti;
  - dopo 24 h smette e lo segnala in UI (stato invariato, avviso);
  - `unref()` sul timer e nessuna sovrapposizione tra cicli;
  - salta le spedizioni di pratiche `annullato` (nessun download e nessuna email);
  - **retention:** cancella i PDF delle etichette 90 giorni dopo `consegnata` o `annullata` e imposta `labelPurgedAt`. Gli snapshot dei destinatari restano, come i dati della pratica. Va annotato in `docs/deploy.md` che i backup contengono anche le etichette.
- `GET /api/spedizioni/[id]/etichetta`: PDF inline con sessione, `Cache-Control: private, no-store`.

- [ ] **Step 1:** Test con il fake (i Review Focus 1–3 sono tutti qui):
  - due `confirmShipment` concorrenti → un solo `save`;
  - credito 0 → `creata`, poi `payShipment` → un solo `save` in tutto;
  - etichetta pronta al quarto tentativo → `etichetta_pronta` ed email inviata una volta anche con due worker tick;
  - `save` con errore di validazione → `bozza` con `lastError` in italiano;
  - `riconsegnato` → ritorno `consegnata`;
  - crash simulato dopo `buyStartedAt` → `errore` "Pagamento da verificare", senza un secondo `buy`;
  - email "Ritiro prenotato" all'acquisto anche con `printerRequired = 0`, e nessuna email se lo switch è spento;
  - pratica annullata → il worker non scarica e non scrive.
- [ ] **Step 2:** Implementa. Commit `feat(shipping): purchase flow, label worker, label route`.

### Task 9: UI spedizione nella pratica

**Files:**
- Create: `src/components/shipping/shipment-sheet.tsx`, `carrier-list.tsx`, `parcel-editor.tsx`, `pricing-picker.tsx`, `insurance-field.tsx`, `shipment-route.tsx`, `status-badge.tsx`, `label-status.tsx`, `src/components/job/shipments-card.tsx`
- Modify: `src/app/(app)/pratiche/[id]/page.tsx` (card Spedizioni), `src/app/(app)/pratiche/[id]/actions.ts` (`quoteShipmentAction`, `confirmShipmentAction`, `payShipmentAction`, `refreshLabelAction`, `markDeliveredAction`, `cancelShipmentAction`); `npx shadcn@latest add radio-group tabs empty`

**Comportamento:** UX §3.3, §5.1–5.5, §6.1, §7, §8, §12.3–12.5, §13.
- Il foglio è uno Sheet in basso su mobile e un Dialog su desktop.
- La quotazione è live, e si riquota cambiando collo o assicurazione (debounce, annullando la richiesta precedente).
- Il bottone primario riporta sempre la cifra: "Paga 6,79 € e prenota".
- Il badge "Prova" compare in sandbox.
- `LabelStatus` usa il polling client con backoff, senza annunci `aria-live` a ogni secondo.

- [ ] **Step 1:** E2E (fake Paccofacile):
  1. apri la pratica corriere → "Richiedi ritiro" → lista corrieri ordinata → paga → rotta "Prenotata" → etichetta pronta dopo il polling;
  2. credito 0 → "Salva e paga dopo" → "Da pagare" → "Paga";
  3. assicurazione accesa → meno corrieri e avviso "N corrieri non assicurano";
  4. nessun corriere → stato vuoto UX §8.3;
  5. axe;
  6. viewport 375 senza scroll orizzontale.
- [ ] **Step 2:** Implementa seguendo i wireframe. Al termine, critica visiva con screenshot mobile e desktop (metodo `frontend-design`: un solo elemento memorabile, cioè la rotta). Commit `feat(shipping): shipments card and request sheet`.

### Task 10: Ritiro dalla presa in carico

**Files:**
- Create: `src/components/intake/pickup-block.tsx`
- Modify: `src/components/intake/intake-form.tsx`, `src/domain/intake.ts` (draft: `pickup: {requested, parcels?, insuranceCents?}`, `DRAFT_VERSION`+1, `parseDraft` whitelist), `src/server/intake.ts` + `src/app/(app)/w/[ws]/nuova/actions.ts` (`after = "ritiro"` → redirect a `/pratiche/<id>?spedizione=ritiro`, come UX §3.4), `src/server/jobs.ts` (bozza `shipment` + aggiornamento indirizzo cliente nella transazione di `createJob`), `src/app/(app)/pratiche/[id]/page.tsx` (apre il foglio con `?spedizione=ritiro|ritorno`)

**Comportamento:** UX §3.1–3.4.
- Con Ingresso = Corriere compare il `PickupBlock`, con il collo calcolato dai dispositivi.
- La quotazione di anteprima parte in background tramite `quotePreviewAction({fromLocality, toLocality, parcels})`, che non ha bisogno di una pratica. Il body di `quote` contiene **solo località e colli**, nessun dato personale, quindi si può chiamare prima che la pratica esista. Cache client di 10 minuti.
- Al salvataggio con `after = "ritiro"`, `createJob` crea nella stessa transazione la spedizione `bozza` (direzione ritiro, colli, assicurazione) e salva sul cliente l'indirizzo completato inline (`updateCustomer`). Il foglio si apre su quella bozza.
- Il bottone primario diventa "Salva e richiedi ritiro". Il campo tracking manuale resta, dentro "Ho già un tracking".
- Se il cliente non ha l'indirizzo, il blocco chiede di completarlo (`AddressField` inline).
- La pratica si salva comunque anche se Paccofacile non risponde.

- [ ] **Step 1:** E2E: presa in carico corriere in 3 tocchi dopo il form (UX §3.4) → pratica creata → foglio aperto con il corriere preselezionato → paga. Con Paccofacile giù, la pratica viene salvata e la bozza mostra "Completa la richiesta".
- [ ] **Step 2:** Unit: migrazione della bozza localStorage dalla versione precedente (nessuna perdita di dati). Commit `feat(intake): request courier pickup on save`.

### Task 11: Spedizione di ritorno a "Pronto"

**Files:**
- Modify: `src/components/job/status-menu.tsx` (follow-up a "Pronto": per le pratiche entrate per corriere compare l'azione del toast definita in UX §4.1 e §12; per quelle al banco resta "Fissa il ritiro". I testi dei bottoni si prendono **sempre** dalla microcopy UX §12), `src/server/shipments.ts` (al pagamento di un ritorno crea un evento calendario `consegna` per gli assegnatari, UX §4.3), `src/server/status.ts` (proposta "Pacco arrivato" a `in_diagnosi` e oltre)

- [ ] **Step 1:** Test:
  - pratica corriere → Pronto → toast con "Spedisci al cliente" → foglio ritorno con mittente laboratorio;
  - pagamento → evento in calendario e in Oggi;
  - Riconsegnato → ritorno consegnato.
- [ ] **Step 2:** Implementa. Commit `feat(shipping): return shipment when job is ready`.

### Task 12: Costi nel preventivo

**Files:**
- Modify: `src/components/job/quote-card.tsx` (`QuoteDialog` con le righe spedizione, UX §6.2), `src/server/quote.ts` (`sendQuote` accetta `shippingCents ≤ amountCents`), `src/server/status.ts` (`JobStatusExtras` + `quoteShippingCents`), `src/app/(app)/pratiche/[id]/actions.ts` (`sendQuoteAction`), `src/domain/settings-validation.ts` + `defaults.ts` (placeholder `{{spedizione}}`), `src/server/public-job.ts` + `src/components/public/quote-panel.tsx` ("di cui spedizione")

- [ ] **Step 1:** Test:
  - totale = intervento + righe selezionate;
  - `shippingCents > amountCents` rifiutato;
  - la stima del ritorno usa il preferito o il più economico;
  - `{{spedizione}}` vuoto se 0;
  - la pagina pubblica non contiene costo né margine (cerca le stringhe nel HTML renderizzato).
- [ ] **Step 2:** Implementa. Commit `feat(quote): shipping share in customer quote`.

### Task 13: Elenco Spedizioni e costi

**Files:**
- Create: `src/app/(app)/spedizioni/page.tsx`, `src/components/shipping/shipments-list.tsx`, `src/server/shipment-list.ts`, `src/app/api/spedizioni/export/route.ts` (CSV), `tests/unit/shipment-list.test.ts`
- Modify: navigazione (sidebar + menu mobile, UX §5.6 e decisione aperta 5), Home "Oggi" (ritiri di oggi), ricerca globale (tracking number → pratica)

**Comportamento:** UX §5.6–5.7.
- Schede: Da fare, In viaggio, Problemi, Tutte.
- Riepilogo del mese: spedizioni, costo, addebitato, margine e credito.
- Il CSV contiene data, pratica, direzione, corriere, id Paccofacile, costo, prezzo al cliente e margine, per il confronto con la fattura Paccofacile.

- [ ] **Step 1:** Test sui totali del mese (Europe/Rome), sui filtri, sul CSV (separatore `;`, decimali con la virgola per Excel italiano) e sulla ricerca per tracking.
- [ ] **Step 2:** Implementa. Commit `feat(shipping): shipments list with monthly costs`.

### Task 14: Comunicazioni al cliente

**Files:**
- Modify: Impostazioni › Messaggi (modifica dei template creati nel Task 8; `MESSAGE_VARS` in `settings-validation.ts`), `src/server/public-job.ts` (`PublicJob.shipments` whitelist), `src/components/public/shipment-panel.tsx`, testo WhatsApp
- Create: `tests/unit/shipping-messages.test.ts`

- [ ] **Step 1:** Test:
  - email di ritiro con allegato solo se `printerRequired`;
  - nessun allegato nella pagina pubblica;
  - `PublicJob` senza campi di costo;
  - WhatsApp con data e fascia.
- [ ] **Step 2:** Implementa. Commit `feat(shipping): customer emails, public page, WhatsApp`.

### Task 15: Rifinitura, documentazione, deploy

- [ ] **Step 1:** Accessibilità e hydration: estendi `tests/e2e/a11y.spec.ts` e `hydration.spec.ts` alle nuove pagine.
- [ ] **Step 2:** Documentazione:
  - `.env.example`, `docs/deploy.md` (chiave Google con restrizione IP del server, variabili, primo avvio in Prova, passaggio a Reale);
  - `README.md`;
  - `deployEnvReport` (warning se Paccofacile o Places non sono configurati).
- [ ] **Step 3:** Prova reale in **sandbox**, poi con una spedizione reale concordata con l'utente: ritiro, etichetta, email, ritorno. Aggiorna `risposte-verificate.md` della skill con eventuali nuove risposte.
- [ ] **Step 4:** Deploy con `scripts/deploy.sh`. Commit `docs: shipping and address setup`.

## Ordine e dipendenze
- **Task 0** per primo: dipende dall'utente.
- **Indirizzi:** Task 1 → Task 3 → Task 2 e Task 4 (Task 2 e Task 4 si possono fare insieme).
- **Spedizioni:** Task 5 (dopo il 3) → Task 7 (usa `AddressParts` del Task 1) → Task 6 (usa `AddressField` del Task 4) → Task 8 → Task 9 → Task 10 → Task 11.
- **Dopo il Task 9:**
  - Task 12, che usa `quoteShipment` del Task 8 per la stima del ritorno;
  - Task 13;
  - Task 14 (template già creati nel Task 8).

  Questi tre si possono fare in parallelo.
- **Task 15** per ultimo.
