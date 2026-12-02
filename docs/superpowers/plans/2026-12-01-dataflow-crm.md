# Dataflow CRM Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** CRM interno per Dataflow con due workspace (Recupero dati `rd`, Riparazioni `re`), presa in carico con seriale univoco, notifiche team/cliente, ricevuta PDF con condizioni e firma, calendario unificato, installabile come PWA.

**Architecture:** Un'unica app Next.js 16 (App Router) con UI shadcn. I dati stanno in un file SQLite (`node:sqlite` + Drizzle). La logica di dominio vive in moduli puri `src/domain/*`. I servizi `src/server/*` ricevono `db` come primo argomento, quindi si testano con un DB in memoria; server actions e route handler li avvolgono con il controllo della sessione. Build `standalone` in locale, deploy su CloudPanel con pm2.

**Tech Stack:** Next.js 16 · React 19 · TypeScript · Tailwind v4 · shadcn CLI v4 (base Radix) · TanStack Table · react-hook-form + zod · Drizzle ORM (`drizzle-orm/node-sqlite`) + drizzle-kit · Better Auth (drizzleAdapter sqlite, plugin `admin`, `nextCookies`) · Serwist (`@serwist/turbopack`) · web-push · nodemailer · @react-pdf/renderer · qrcode · signature_pad · date-fns (it) · next-themes · Vitest · Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-dataflow-crm-design.md`

## Global Constraints

- Testi UI, email, PDF in **italiano**. Date `dd/MM/yyyy` (`HH:mm` dove serve), fuso **Europe/Rome**, importi `Intl.NumberFormat('it-IT',{style:'currency',currency:'EUR'})`, importi salvati in **centesimi** (integer).
- Runtime compatibile con **Node 22.13+** (server: 22.23). **Nessuna dipendenza nativa** (vietati better-sqlite3, sharp, bcrypt nativo, canvas): la build fatta su Windows deve girare su Linux.
- Next.js 16: **`src/proxy.ts`** (non middleware), `params`/`searchParams` asincroni, `output: "standalone"`, `images.unoptimized: true`.
- Tutti i componenti UI sono **shadcn/ui** (base Radix) aggiunti con `npx shadcn@latest add …`; nessun'altra libreria di componenti.
- Prima di usare un'API di libreria, verificarla con ctx7: `npx ctx7@latest docs <id> "<domanda>"`. ID: `/vercel/next.js`, `/shadcn-ui/ui`, `/serwist/serwist`, `/better-auth/better-auth`, `/drizzle-team/drizzle-orm-docs`, `/web-push-libs/web-push`.
- Workspace: chiavi `rd` / `re`, prefissi `RD` / `RE`, colori `rd` = blu, `re` = ambra.
- Codici: pratica `RD-2026-0001` (anno della creazione, Europe/Rome, 4 cifre minimo); dispositivo senza seriale `DF-000123` (6 cifre minimo, sequenza mai riusata).
- Stati (chiave → etichetta): `preso_in_carico` Preso in carico · `in_diagnosi` In diagnosi · `preventivo_inviato` Preventivo inviato · `approvato` Approvato · `rifiutato` Rifiutato · `in_lavorazione` In lavorazione · `pronto` Pronto · `riconsegnato` Riconsegnato · `annullato` Annullato. Terminali: `riconsegnato`, `annullato`.
- Dati: `DATA_DIR` (default `./data`), DB `${DATA_DIR}/crm.sqlite` (WAL, `foreign_keys=ON`), upload in `${DATA_DIR}/uploads/<jobId>/<uuid>.<ext>`, email di test in `${DATA_DIR}/outbox/`.
- **Mai** in ricevuta, email o pagine pubbliche: password o cifratura del cliente, note interne. Le pagine pubbliche (`/s/*`, `/firma/*`) mostrano solo: codice, workspace, tipo e marca/modello del dispositivo, stato con le date, preventivo (importo e descrizione) e dati aziendali.
- Ogni mutazione lato server verifica la sessione. Impostazioni e utenti sono **solo per admin** (ruolo Better Auth `admin`; il ruolo `user` si mostra come "Operatore").
- Mobile-first: tutte le schermate vanno usate a 375 px, con target touch ≥ 44 px.
- Commit piccoli, uno per task; ogni messaggio termina con `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Telefoni scritti in modi diversi** (`347 123 4567`, `+39 347…`, `0039…`, fisso `0532…`, estero `+41…`, testo sporco): il link WhatsApp deve aprire il numero giusto. Se il numero non è valido, il pulsante resta disabilitato e spiega perché. Test in Task 4.
2. **Due prese in carico salvate di seguito o a cavallo del capodanno**: codici consecutivi e distinti, nessun `DF-` duplicato, `RD-2027-0001` dal primo gennaio. Test in Task 4 e Task 7.
3. **Lo stesso seriale scritto in modi diversi** (minuscole, spazi interni, spazi ai lati): deve essere riconosciuto come lo stesso dispositivo. Test in Task 4 e Task 7.
4. **Cliente senza email o senza telefono**: il cambio di stato riesce comunque, la timeline dice "Email non inviata: cliente senza email" e il WhatsApp è disabilitato. Test in Task 9.
5. **Link del preventivo vecchio o cliccato due volte**: una versione superata non si può approvare e il cliente vede il preventivo attuale; il doppio clic dà lo stesso esito senza doppie notifiche. Test in Task 10.

---

## File Structure

```
src/
  proxy.ts                         redirect a /login senza cookie di sessione (esclusi pubblici)
  instrumentation.ts               migrazioni all'avvio (runtime nodejs)
  db/schema.ts                     tutte le tabelle Drizzle
  db/client.ts                     getDb() singleton, openDb(path)
  db/migrate.ts                    runMigrations(db)
  domain/                          logica pura, nessun I/O
    serial.ts codes.ts catalog.ts status.ts phone.ts templates.ts
    crypto.ts rules.ts ics.ts label-grid.ts defaults.ts
  server/                          servizi (db, input, deps) → risultato
    sequences.ts customers.ts devices.ts jobs.ts notes.ts attachments.ts
    status.ts quote.ts signature.ts notify.ts push.ts mailer.ts
    events.ts settings.ts search.ts tasks.ts todo.ts users.ts
  lib/auth.ts auth-client.ts session.ts utils.ts
  pdf/fonts.ts receipt.tsx labels.tsx
  app/
    (auth)/login/page.tsx
    (app)/layout.tsx page.tsx (Oggi)
    (app)/w/[ws]/page.tsx  (app)/w/[ws]/nuova/page.tsx
    (app)/pratiche/[id]/page.tsx  (app)/clienti/…  (app)/calendario/page.tsx
    (app)/impostazioni/… (admin)  (app)/profilo/page.tsx
    s/[token]/page.tsx  firma/[token]/page.tsx  ~offline/page.tsx
    manifest.ts  sw.ts  serwist/[path]/route.ts
    api/auth/[...all]/route.ts  api/healthz/route.ts  api/devices/check/route.ts
    api/files/[id]/route.ts  api/jobs/[id]/receipt/route.ts  api/jobs/[id]/labels/route.ts
    api/push/subscribe/route.ts  api/calendar/[token]/route.ts
  components/                      shell/, intake/, job/, calendar/, pwa/, ui/ (shadcn)
assets/fonts/                      Inter-Regular.ttf, Inter-SemiBold.ttf (per react-pdf)
drizzle/                           migrazioni SQL generate
scripts/create-user.ts deploy.sh backup.mjs
tests/helpers/db.ts tests/unit/*.test.ts tests/e2e/*.spec.ts
```

Convenzioni: gli id sono `text` (`crypto.randomUUID()`), le date sono `integer` in modalità `timestamp_ms`. Ogni servizio ha la firma `fn(db: Db, input, deps)`. `Db` è il tipo esportato da `src/db/client.ts`. **Un solo tipo `Deps`** in `src/server/deps.ts` (Task 2): `{ now: () => Date; mailer: Mailer; notify: (p: NotifyPayload) => Promise<void>; baseUrl: string }`, con `NotifyPayload = { userIds: string[]; title: string; body: string; url: string }`. `getDeps()` costruisce le dipendenze reali: fino al Task 9 `mailer` scrive nell'outbox, fino al Task 13 `notify` scrive solo nel log. Nei test si usa `testDeps(overrides)` da `tests/helpers/deps.ts`: `now` fisso a `2026-12-02T09:00:00Z`, mailer e notify che registrano le chiamate in array.

---

### Task 1: Scaffold, tooling e test harness

**Files:**
- Create: progetto Next in `C:\Users\echo\Desktop\projects\CRM-recupero` (la cartella contiene già `docs/`, che create-next-app accetta), `vitest.config.ts`, `playwright.config.ts`, `tests/unit/smoke.test.ts`, `.env.example`, `.gitignore` (+ `data/`, `.e2e-data/`, `.env`)
- Modify: `next.config.ts`, `package.json`

**Interfaces:**
- Produces: script npm `dev`, `build`, `start`, `test` (vitest run), `test:e2e` (playwright), `db:generate` (drizzle-kit generate); alias `@/*` → `src/*`.

- [ ] **Step 1:** `git init`, poi `npx create-next-app@latest . --ts --tailwind --eslint --app --src-dir --import-alias "@/*" --use-npm --turbopack --yes`, poi `npx shadcn@latest init -b radix` (preset di default). Verifica i flag con ctx7 se il CLI li rifiuta.
- [ ] **Step 2:** In `next.config.ts` imposta `output: "standalone"` e `images: { unoptimized: true }`. In `package.json` aggiungi `"engines": { "node": ">=22.13" }`. Installa vitest, @playwright/test, next-themes, date-fns, zod, react-hook-form, @hookform/resolvers.
- [ ] **Step 3:** Scrivi `tests/unit/smoke.test.ts`, che asserisce `cn("a", false && "b", "c") === "a c"`. Lancia `npm test`: deve passare (PASS).
- [ ] **Step 4:** `.env.example` con le chiavi `DATA_DIR`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `SECRETS_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `MAIL_TRANSPORT` (`smtp`|`outbox`), `PUBLIC_BASE_URL`.
- [ ] **Step 5:** `npm run build` deve passare. Commit `chore: scaffold Next 16 + shadcn + test harness`. Includi anche i file in `docs/`.

### Task 2: Schema database, client e migrazioni

**Files:**
- Create: `src/db/schema.ts`, `src/db/client.ts`, `src/db/migrate.ts`, `src/instrumentation.ts`, `drizzle.config.ts`, `src/server/deps.ts` (tipi `Deps`, `NotifyPayload`, `Mailer` + `getDeps()` provvisorio), `tests/helpers/db.ts`, `tests/helpers/deps.ts`, `tests/unit/db.test.ts`

**Interfaces:**
- Produces:
  - `openDb(file: string): Db` (`DatabaseSync` + `PRAGMA journal_mode=WAL; foreign_keys=ON`), `getDb(): Db` (singleton su `${DATA_DIR}/crm.sqlite`, crea la cartella), `runMigrations(db: Db): void` (migrator `drizzle-orm/node-sqlite/migrator`, cartella `drizzle/`), `createTestDb(): Db` (`:memory:` + migrazioni).
  - Tabelle e colonne principali:
    - `customer`: kind `privato|azienda`, name, companyName?, taxCode?, phone?, email?, address?, privacyAcceptedAt?, notes?, createdAt.
    - `device`: id, type, brand?, model?, capacity?, `serial` **UNIQUE**, serialGenerated bool, printedSerial? (indice), createdAt.
    - `job`: id, `code` UNIQUE, workspace, customerId, status, urgency `standard|priorita|emergenza`, category?, symptoms (json string[]), description, priorityData?, secretEnc?, destinationMedia?, accessories?, visualCondition?, intakeMode `banco|corriere`, tracking?, linkedJobId?, `publicToken` UNIQUE, signToken?, signTokenExpiresAt?, signature json?, quoteAmountCents?, quoteDescription?, quoteVersion int default 0, quoteSentAt?, quoteResponse json?, createdById, createdAt, updatedAt, statusChangedAt.
    - `job_device`: jobId, deviceId, position?, PK(jobId, deviceId).
    - `job_assignee`: jobId, userId, PK.
    - `note`: id, jobId, authorId, body, createdAt.
    - `attachment`: id, jobId, kind `foto|scansione_firma|firma`, path, mime, size, createdById, createdAt.
    - `status_event`: id, jobId, from?, to, byUserId?, byCustomer bool, at, emailStatus `inviata|non_inviata_no_email|disattivata|errore`, whatsappClickedAt?.
    - `event`: id, title, kind `consegna|ritiro|appuntamento|scadenza|promemoria`, startsAt, endsAt?, allDay, workspace?, jobId?, notes?, createdById.
    - `event_assignee`, `assignment_rule`: id, workspace, deviceType?, category?, urgency?, userIds json, position, enabled.
    - `push_subscription`: id, userId, endpoint UNIQUE, p256dh, auth, createdAt.
    - `setting`: key PK, value json.
    - `sequence`: name PK, value int.
    - `secret_reveal`: jobId, userId, at.
  - Le tabelle di Better Auth (`user`, `session`, `account`, `verification`) le genera il CLI di Better Auth nel Task 3 e le esporta lo stesso schema.

- [ ] **Step 1:** Test in `tests/unit/db.test.ts`:
  - `"device.serial is unique"`: due insert con lo stesso serial devono lanciare un errore.
  - `"foreign keys enforced"`: un `job` con customerId inesistente deve lanciare un errore.
- [ ] **Step 2:** Lancia `npm test -- db`: deve FALLIRE (moduli mancanti).
- [ ] **Step 3:** Implementa schema, client e migrate; `npm run db:generate`; in `instrumentation.ts` chiama `runMigrations(getDb())` quando `NEXT_RUNTIME === "nodejs"`.
- [ ] **Step 4:** Lancia `npm test -- db`: deve passare (PASS).
- [ ] **Step 5:** Commit `feat(db): schema, node:sqlite client, migrations`.

### Task 3: Autenticazione, proxy, login e utenti

**Files:**
- Create: `src/lib/auth.ts`, `src/lib/auth-client.ts`, `src/lib/session.ts`, `src/proxy.ts`, `src/app/api/auth/[...all]/route.ts`, `src/app/(auth)/login/page.tsx`, `src/app/api/healthz/route.ts`, `scripts/create-user.ts`, `tests/e2e/auth.spec.ts`
- Modify: `src/db/schema.ts` (tabelle auth + campi user)

**Interfaces:**
- Produces:
  - `auth` (betterAuth con `drizzleAdapter(db,{provider:"sqlite"})`, `emailAndPassword:{enabled:true, disableSignUp:true}`, plugin `admin()` e `nextCookies()`; `user.additionalFields`: `notifyPush` bool default true, `notifyEmail` bool default true, `icalToken` string).
  - `requireUser(): Promise<SessionUser>` → redirect a `/login` se manca la sessione. `requireAdmin(): Promise<SessionUser>` → `forbidden()`/403 se `role !== "admin"`.
  - `SessionUser = { id, name, email, role: "admin"|"user" }`.
  - `npm run user:create -- --email --name --password --role admin|user`.
  - `GET /api/healthz` → `{ ok: true }` dopo un `select 1`.
  - `proxy.ts` lascia passare: `/login`, `/api/auth`, `/api/healthz`, `/s/`, `/firma/`, `/api/calendar/`, `/serwist/`, `/manifest.webmanifest`, `/~offline`, icone e statici.
- [ ] **Step 1:** Configura Playwright: `webServer` = `npm run build && npm run start -- -p 3100` con `DATA_DIR=.e2e-data` e `MAIL_TRANSPORT=outbox`; `globalSetup` crea l'admin `admin@test.local` / `Test-Password-1` con lo script; progetti `mobile` (iPhone 13) e `desktop`.
- [ ] **Step 2:** Test e2e in `auth.spec.ts`:
  - `"redirects to login"`: `/` porta a `/login`.
  - `"logs in"`: dopo il login si vede il testo "Oggi".
  - `"wrong password shows error"`: compare "Email o password non corretti".
  - `"healthz public"`: risponde 200 con `{ok:true}`.
- [ ] **Step 3:** Lancia `npm run test:e2e -- auth`: deve FALLIRE.
- [ ] **Step 4:** Implementa. La pagina di login è una Card shadcn centrata con logo/nome "Dataflow CRM", campi email e password e pulsante "Accedi". Genera lo schema auth col CLI di Better Auth (verifica il comando con ctx7) e unisci il risultato in `schema.ts`.
- [ ] **Step 5:** Lancia `npm run test:e2e -- auth`: deve passare (PASS). Commit `feat(auth): better-auth login, proxy, user script`.

### Task 4: Dominio puro (seriali, codici, catalogo, stati, telefono, template, cifratura)

**Files:**
- Create: `src/domain/serial.ts`, `codes.ts`, `catalog.ts`, `status.ts`, `phone.ts`, `templates.ts`, `crypto.ts`, `src/server/sequences.ts`, `tests/unit/domain.test.ts`, `tests/unit/sequences.test.ts`

**Interfaces:**
- Produces:
  - `normalizeSerial(raw: string): string`: trim, maiuscolo, rimuove ogni spazio interno; trattini e punti restano.
  - `isNoSerial(normalized: string): boolean`: vero se la stringa è composta solo da zeri (`/^0+$/`).
  - `formatJobCode(ws: "rd"|"re", year: number, n: number): string` → `RD-2026-0001`. `formatDeviceCode(n: number): string` → `DF-000123`.
  - `nextSequence(db, name: string): number`: in transazione, upsert `value = value + 1 RETURNING value`. I nomi sono `job:RD:2026` e `device:DF`.
  - `WORKSPACES = { rd: { label: "Recupero dati", prefix: "RD" }, re: { label: "Riparazioni", prefix: "RE" } }`.
  - `DEVICE_TYPES: Record<Workspace, {key,label,multiDisk?:boolean}[]>`:
    - rd: `hdd` HDD, `ssd` SSD, `nas` NAS (multiDisk), `raid` RAID (multiDisk), `usb_sd` USB/SD, `smartphone` Smartphone, `server` Server (multiDisk), `altro` Altro.
    - re: `pcb_hdd_ssd` PCB HDD/SSD, `scheda_pc` Scheda PC/notebook, `console` Console, `smartphone_tablet` Smartphone/tablet, `elettronica_varia` Elettronica varia.
  - `symptomsFor(type: string): string[]`: le liste le decide il builder, almeno 4 voci per tipo.
  - `STATUSES` (ordine e etichette dai Global Constraints), `suggestedNext(s: Status): Status | null`, con la catena `preso_in_carico→in_diagnosi→preventivo_inviato→approvato→in_lavorazione→pronto→riconsegnato` e `rifiutato→pronto`. `isTerminal(s)`.
  - `toWhatsAppNumber(raw: string | null): string | null`:
    1. tieni solo cifre e un eventuale `+` iniziale;
    2. `00` iniziale → `+`;
    3. con `+` → cifre;
    4. se inizia con `3` o `0` (numero italiano senza prefisso) → `39` + numero;
    5. se le cifre risultanti non sono 8–15 → `null`.
  - `buildWhatsAppUrl(phone, text): string | null` → `https://wa.me/<n>?text=<encodeURIComponent>`.
  - `renderTemplate(tpl: string, vars: Record<string,string>): string`: sostituisce i `{{chiave}}`; una chiave sconosciuta diventa stringa vuota.
  - `encryptSecret(plain: string, keyB64: string): string` → `v1.<iv>.<tag>.<ct>` (AES-256-GCM, iv di 12 byte, base64url); `decryptSecret(token, keyB64): string`.
- [ ] **Step 1:** Test in `domain.test.ts`, uno per riga:
  - `normalizeSerial("  wd-wx41 a123 ")` → `"WD-WX41A123"`.
  - `isNoSerial("0000")` → true; `isNoSerial("000")` → true; `isNoSerial("0A00")` → false.
  - `formatJobCode("rd",2026,1)` → `"RD-2026-0001"`; `formatJobCode("re",2026,12345)` → `"RE-2026-12345"`; `formatDeviceCode(123)` → `"DF-000123"`.
  - `toWhatsAppNumber`: `"347 123 4567"` → `"393471234567"`; `"+39 347-123.4567"` → `"393471234567"`; `"0039 3471234567"` → `"393471234567"`; `"0532 123456"` → `"390532123456"`; `"+41 79 123 45 67"` → `"41791234567"`; `"12"` → null; `null` → null; `"abc"` → null.
  - `buildWhatsAppUrl("3471234567","Ciao è pronto")` → `"https://wa.me/393471234567?text=Ciao%20%C3%A8%20pronto"`.
  - `renderTemplate("Ciao {{cliente}} {{x}}",{cliente:"Anna"})` → `"Ciao Anna "`.
  - `suggestedNext("rifiutato")` → `"pronto"`; `suggestedNext("riconsegnato")` → null.
  - Cifratura: andata e ritorno identici; un token manomesso lancia un errore; due cifrature dello stesso testo danno token diversi.
  - Ogni tipo di `DEVICE_TYPES` ha almeno 4 sintomi.
- [ ] **Step 2:** Test in `sequences.test.ts` (su `createTestDb`): 50 chiamate a `nextSequence(db,"job:RD:2026")` → 1..50 senza buchi; i nomi `job:RD:2026` e `job:RD:2027` sono indipendenti.
- [ ] **Step 3:** Lancia `npm test`: deve FALLIRE. Implementa. Lancia `npm test`: deve passare (PASS).
- [ ] **Step 4:** Commit `feat(domain): serial, codes, catalog, status, phone, templates, crypto`.

### Task 5: Impostazioni con default e bozza condizioni

**Files:**
- Create: `src/domain/defaults.ts`, `src/server/settings.ts`, `tests/unit/settings.test.ts`

**Interfaces:**
- Produces:
  - `Settings` con:
    - `company { name, legalName, vat, rea, address, phone, email, pec, website }`;
    - `conditions { rd: string, re: string }`;
    - `templates: Record<Status, { emailEnabled: boolean, subject: string, body: string, whatsapp: string }>`;
    - `quoteTemplate { subject, body }`;
    - `staleDays` (default 7), `custodyDays` (default 90), `workCopyDays` (default 30).
  - `getSettings(db): Settings`: unisce i default con le righe di `setting`. `updateSettings(db, patch: DeepPartial<Settings>): Settings`.
  - Default azienda, dal sito: name "Dataflow"; legalName "Dataflow di Carta Francesco"; vat "02211980384"; rea "FE-263912"; address "Corso della Giovecca 47/4, 44121 Ferrara (FE)"; phone "+39 351 335 7923"; email "info@data-flow.pro"; pec "francescocarta.fe@pec.it"; website "https://data-flow.pro".
  - Condizioni `rd` e `re`: bozza in italiano, con i punti della spec (sezione Documenti) e la prima riga "BOZZA — testo da far verificare a un legale". Durate come placeholder `{{custodyDays}}` e `{{workCopyDays}}`.
  - Template email e WhatsApp per ogni stato. Variabili: `{{cliente}}`, `{{codice}}`, `{{stato}}`, `{{dispositivo}}`, `{{link}}`, `{{azienda}}`, `{{importo}}`. Tono tecnico e rassicurante.
- [ ] **Step 1:** Test:
  - `getSettings` su un DB vuoto restituisce `company.vat === "02211980384"`.
  - Dopo `updateSettings(db,{company:{phone:"x"}})`, `phone === "x"` e `vat` non cambia.
  - Ogni stato ha un template non vuoto.
  - `conditions.rd` contiene "BOZZA".
- [ ] **Step 2:** Lancia i test: devono FALLIRE. Implementa. Rilancia: devono passare (PASS). Commit `feat(settings): defaults, draft conditions, templates`.

### Task 6: Shell dell'app, tema e navigazione

**Files:**
- Create: `src/app/(app)/layout.tsx`, `src/app/(app)/page.tsx` (vuota, titolo "Oggi"), `src/components/shell/app-sidebar.tsx`, `bottom-nav.tsx`, `new-intake-button.tsx`, `theme-provider.tsx`, `tests/e2e/shell.spec.ts`
- shadcn: `sidebar`, `button`, `dropdown-menu`, `avatar`, `sheet`, `sonner`, `badge`, `separator`, `tooltip`

**Interfaces:**
- Consumes: `requireUser()` (Task 3), `WORKSPACES` (Task 4).
- Produces:
  - Navigazione: "Oggi" (`/`), "Recupero dati" (`/w/rd`), "Riparazioni" (`/w/re`), "Calendario" (`/calendario`), "Clienti" (`/clienti`), "Impostazioni" (`/impostazioni`, solo admin).
  - Da desktop (≥ md) c'è la sidebar shadcn collassabile; da mobile una bottom bar con 4 voci (Oggi, RD, RE, Calendario), il pulsante centrale "+" e il resto nel menu utente.
  - Il pulsante "Nuova presa in carico" apre la scelta del workspace e va a `/w/<ws>/nuova`.
  - `<Toaster/>` globale; tema chiaro/scuro con next-themes.
- [ ] **Step 1:** Test e2e: `"desktop shows sidebar items"` e `"mobile shows bottom nav and + opens workspace choice"`, che porta a `/w/rd/nuova` dopo il tap su "Recupero dati"; `"operator does not see Impostazioni"`. L'operatore si crea in globalSetup.
- [ ] **Step 2:** Il test deve FALLIRE. Implementa. Il test deve passare (PASS). Commit `feat(ui): app shell, sidebar, bottom nav, theme`.

### Task 7: Clienti, dispositivi e creazione pratica (servizi)

**Files:**
- Create: `src/server/customers.ts`, `src/server/devices.ts`, `src/server/jobs.ts`, `src/domain/rules.ts`, `tests/unit/jobs.test.ts`, `tests/unit/rules.test.ts`

**Interfaces:**
- Consumes: `nextSequence`, `normalizeSerial`, `isNoSerial`, `formatJobCode`, `formatDeviceCode`, `encryptSecret`.
- Produces:
  - `customerInput` (zod): `name` obbligatorio; almeno uno tra `phone` ed `email` (messaggio "Inserisci almeno telefono o email"); email valida se presente.
  - `createCustomer(db, input): Customer`, `updateCustomer(db, id, input)`, `findCustomers(db, q, limit=10)`: cerca in nome, ragione sociale, email e nelle cifre del telefono.
  - `checkSerial(db, raw): { normalized, noSerial: boolean, existing: { device, jobs: {id,code,createdAt,status}[] } | null }`.
  - `DuplicateSerialError(deviceId)`.
  - `resolveDevice(db, d: IntakeDevice): { deviceId, serial, generated }`, che sceglie tra quattro casi:
    1. seriale vuoto o di soli zeri → nuovo device con `DF-` e `serialGenerated=true`;
    2. seriale esistente e `sameAsDeviceId === existing.id` → riusa il device e aggiorna marca/modello se erano vuoti;
    3. seriale esistente e `differentDevice=true` → nuovo device con `DF-`, `printedSerial` = seriale letto;
    4. seriale esistente senza nessuna delle due scelte → `DuplicateSerialError`.

    Altrimenti crea un nuovo device col seriale normalizzato.
  - `IntakeInput` (zod): `workspace`, `customerId`, `devices` (min 1) di `{type, brand?, model?, capacity?, serial, sameAsDeviceId?, differentDevice?, position?}`, `category?`, `symptoms: string[]`, `description` (min 3), `priorityData?`, `secret?`, `destinationMedia?`, `accessories?`, `visualCondition?`, `intakeMode`, `tracking?`, `urgency`, `linkedJobId?`. I campi solo-RD vengono ignorati per `re`.
  - `matchAssignees(rules: Rule[], job: {workspace, deviceTypes: string[], category?: string|null, urgency}, activeUserIds: string[]): string[]`: unione degli `userIds` delle regole abilitate e corrispondenti. Un campo null vale "qualsiasi"; `deviceType` corrisponde se è in `job.deviceTypes`. Le regole si filtrano sugli utenti attivi; risultato vuoto → `activeUserIds`.
  - `createJob(db, input, byUserId, deps: Deps): { job, deviceIds, assigneeIds }`. Tutto avviene in un'unica transazione:
    - codice con `nextSequence("job:<PREFIX>:<anno Europe/Rome di now>")`;
    - `publicToken` = 32 byte in base64url;
    - `secretEnc` = cifratura di `secret`;
    - `status_event` iniziale (`from` null, `to` `preso_in_carico`, `emailStatus` `disattivata`);
    - assegnatari da `matchAssignees`.

    Dopo il commit chiama `deps.notify({ userIds: assigneeIds, title: "Nuova pratica <code>", body: "<tipo> · <cliente>", url: "/pratiche/<id>" })`.
  - `updateJobDetails(db, id, patch, byUserId, deps)`: se cambiano tipo, categoria o urgenza ricalcola gli assegnatari e notifica **solo i nuovi**.
- [ ] **Step 1:** Test in `rules.test.ts`:
  - Una regola `{deviceType:"nas"}` sui tipi `["nas"]` → i suoi utenti.
  - Due regole corrispondenti → unione senza duplicati.
  - Nessuna regola corrispondente → tutti gli utenti attivi.
  - Una regola disabilitata viene ignorata.
  - Gli utenti disattivati vengono rimossi.
- [ ] **Step 2:** Test in `jobs.test.ts` (deps finti, `now` fisso):
  - `"0000 generates DF code"` → serial `DF-000001`, `serialGenerated`.
  - `"second no-serial gets DF-000002"`.
  - `"duplicate serial without choice throws DuplicateSerialError"`; il controllo di unicità vale anche con `" wd123 "` vs `"WD123"`.
  - `"sameAsDeviceId reuses device and both jobs list it"`.
  - `"differentDevice creates DF device with printedSerial"`.
  - `"NAS with 4 disks creates 4 job_device rows with positions"`.
  - `"codes are consecutive per workspace and independent"`: RD-2026-0001, RD-2026-0002, RE-2026-0001.
  - `"year rollover"`: `now = 2027-01-01T00:30 Europe/Rome` (cioè 2026-12-31T23:30Z) → `RD-2027-0001`.
  - `"secret stored encrypted"`: `secretEnc` diverso dal testo in chiaro, `decryptSecret` lo restituisce.
  - `"notify called with assignees"`.
  - `"customer requires phone or email"`.
  - `"updateJobDetails notifies only new assignees"`.
- [ ] **Step 3:** I test devono FALLIRE. Implementa. I test devono passare (PASS). Commit `feat(jobs): customers, serial resolution, job creation, assignment rules`.

### Task 8: Form "Nuova presa in carico"

**Files:**
- Create: `src/app/(app)/w/[ws]/nuova/page.tsx`, `actions.ts`, `src/components/intake/intake-form.tsx`, `customer-picker.tsx`, `device-fields.tsx`, `serial-field.tsx`, `symptom-chips.tsx`, `src/app/api/devices/check/route.ts`, `tests/e2e/intake.spec.ts`
- shadcn: `form`/`field`, `input`, `textarea`, `select`, `toggle-group`, `command`, `popover`, `dialog`, `alert`, `card`, `radio-group`

**Interfaces:**
- Consumes: `createCustomer`, `findCustomers`, `checkSerial`, `createJob`, `DEVICE_TYPES`, `symptomsFor`.
- Produces:
  - Server action `createJobAction(input: IntakeInput, after: "open"|"print"|"sign")`. Restituisce `{ ok: true, jobId }` oppure `{ ok: false, fieldErrors | duplicate: {deviceIndex, existing} }`.
  - Redirect dopo il salvataggio: `open` → `/pratiche/<id>`; `print` → `/pratiche/<id>?stampa=1` (apre il PDF); `sign` → `/pratiche/<id>?firma=1`.
  - `GET /api/devices/check?serial=` → il risultato di `checkSerial` (richiede sessione).

Il layout è una pagina unica divisa in tre sezioni (Cliente · Dispositivi · Problema), come nel mockup della spec:
- **Footer:** su mobile resta fisso in basso con "Salva" come pulsante primario e "Salva e stampa" / "Salva e firma" come secondari.
- **Cliente:** un Command con ricerca e una voce "Crea nuovo «testo»", che apre un form inline (nome, telefono, email, privato/azienda).
- **Seriale:** controllo con debounce di 300 ms. In caso di duplicato compare un Alert inline con le pratiche precedenti (con link) e due pulsanti: "È lo stesso dispositivo" / "È un altro dispositivo". Il pulsante "Nessun seriale" scrive `0000` e mostra "Verrà assegnato un codice DF- da stampare in etichetta".
- **Più dischi:** per i tipi `multiDisk` compare "Aggiungi disco", che crea un altro dispositivo con `position` "Disco N".
- **Campi solo-RD:** dati prioritari, password/cifratura (input `type=password` con pulsante mostra), supporto di destinazione.
- **Corriere:** se `intakeMode=corriere` compare il campo tracking.
- **Collegamento PCB ↔ recupero:** in RE, per il tipo `pcb_hdd_ssd`, compare il campo facoltativo "Collega a pratica di recupero" (Command che cerca le pratiche RD dello stesso cliente) e imposta `linkedJobId`. Dalla pratica RD si può fare il contrario con "Crea riparazione collegata", che apre `/w/re/nuova?da=<id>` con cliente e collegamento già compilati.
- **Bozza automatica:** il form salva una bozza in `localStorage` (`intake-draft-<ws>`) a ogni modifica, la ripropone alla riapertura ("Riprendi bozza" / "Scarta") e la cancella dopo un salvataggio riuscito.
- [ ] **Step 1:** Test e2e:
  - `"creates RD job with new customer and serial"` → arriva alla pagina pratica con codice `RD-` visibile.
  - `"duplicate serial shows choices"`: con lo stesso seriale salvato prima, compare "È lo stesso dispositivo"; scelto quello, salva e la pratica mostra il dispositivo.
  - `"Nessun seriale assigns DF code"` → nella pratica compare `DF-`.
  - `"required fields block submit"`: senza seriale compare "Il seriale è obbligatorio"; senza cliente compare "Seleziona o crea un cliente".
  - `"draft survives reload"`.
  - `"NAS add disk"`.
- [ ] **Step 2:** I test devono FALLIRE. Implementa. I test devono passare (PASS). Commit `feat(intake): nuova presa in carico form`.

### Task 9: Liste workspace, pagina pratica, note, foto, stati, email cliente, WhatsApp, ricerca

**Files:**
- Create: `src/app/(app)/w/[ws]/page.tsx`, `src/components/job/jobs-table.tsx`, `src/app/(app)/pratiche/[id]/page.tsx`, `actions.ts`, `src/components/job/*` (header, status-menu, devices, timeline, notes, photos, quote-card, secret-reveal, linked-jobs), `src/server/notes.ts`, `attachments.ts`, `status.ts`, `mailer.ts`, `search.ts`, `src/app/api/files/[id]/route.ts`, `src/components/shell/search-command.tsx`, `src/app/(app)/clienti/page.tsx`, `src/app/(app)/clienti/[id]/page.tsx`, `tests/unit/status.test.ts`, `tests/unit/search.test.ts`, `tests/e2e/job.spec.ts`
- shadcn: `table`, `tabs`, `command` (dialog ⌘K), `alert-dialog`, `switch`, `scroll-area`, `skeleton`

**Interfaces:**
- Consumes: `getSettings`, `renderTemplate`, `buildWhatsAppUrl`, `suggestedNext`, `isTerminal`, `decryptSecret`.
- Produces:
  - Mailer: `Mailer = { send(msg: {to, subject, text, html?, attachments?: {filename, content: Buffer}[]}): Promise<void> }`. `getMailer()` usa `MAIL_TRANSPORT=outbox` (scrive un JSON in `${DATA_DIR}/outbox/<ts>.json`, che è il "SMTP di test" usato al posto di Mailpit) oppure `smtp` (nodemailer). Senza `SMTP_HOST` ripiega su outbox con un warning nel log.
  - `changeStatus(db, {jobId, to, byUserId, byCustomer?: boolean, sendEmail, emailOverride?: {subject, body}}, deps: Deps): { event, whatsappUrl: string|null, emailStatus }` (`emailOverride` lo usa `sendQuote`):
    - registra `status_event` e `statusChangedAt`;
    - invia l'email se il template è abilitato, `sendEmail` è vero e il cliente ha l'email. Altrimenti `emailStatus` vale `non_inviata_no_email` o `disattivata`; se l'invio fallisce vale `errore`, senza annullare il cambio di stato;
    - con stato terminale imposta `secretEnc = null`;
    - `whatsappUrl` è costruito dal template WhatsApp con `{{link}} = baseUrl/s/<publicToken>`.
  - `markWhatsAppClicked(db, eventId)`.
  - `addNote(db, {jobId, authorId, body})`.
  - `saveAttachment(db, {jobId, kind, file: {buffer, mime}}, byUserId)`: accetta solo `image/webp`, `image/jpeg`, `image/png`, `application/pdf`, al massimo 8 MB.
  - `revealSecret(db, jobId, userId): string|null`: registra una riga in `secret_reveal`.
  - `searchAll(db, q): {jobs: {id,code,customer,status}[], customers: {id,name}[]}`. Cerca su codice, `serial`, `printedSerial`, nome cliente, email e cifre del telefono (almeno 4 cifre); massimo 20 risultati.
  - `GET /api/files/[id]`: richiede sessione e risponde in streaming con il `mime` del file.
  - UI:
    - **Lista:** tabella con codice, cliente, dispositivo, stato (badge colorato), urgenza, assegnatari, giorni dall'ultimo cambio; filtri per stato (chip con conteggi), assegnatario e urgenza.
    - **Pratica:** header con codice, badge stato, pulsante primario "→ <suggestedNext>" e menu "Cambia stato". Il cambio apre un dialog con lo switch "Invia email al cliente" e, dopo la conferma, un toast con il pulsante "Avvisa su WhatsApp", disabilitato con tooltip se il numero manca o non è valido.
    - **Foto:** `<input type=file accept="image/*" capture="environment" multiple>`; il browser ridimensiona a 1600 px di lato lungo in webp (qualità 0.8) prima del caricamento.
    - **Password:** "Mostra password" chiede conferma e la scrive nel registro.
    - **Ricerca:** ⌘K, più un'icona nell'header su mobile.
    - **Storico del dispositivo:** la card Dispositivi mostra per ogni dispositivo "Altre pratiche con questo dispositivo" (via `job_device`), con link; le pratiche collegate (`linkedJobId`, in entrambe le direzioni) stanno in una card dedicata.
    - **QR delle etichette:** puntano a `/pratiche/<id>`, quindi la fotocamera del telefono apre direttamente la pratica (con login se serve); non serve uno scanner nell'app.
- [ ] **Step 1:** Test in `status.test.ts`:
  - `"sends email when customer has email"`: viene chiamato `mailer.send` con l'oggetto renderizzato dal template.
  - `"no email → status changes, emailStatus non_inviata_no_email"`.
  - `"no valid phone → whatsappUrl null"`.
  - `"sendEmail false → disattivata"`.
  - `"mailer throws → emailStatus errore, status still changed"`.
  - `"terminal status clears secretEnc"`.
  - `"whatsappUrl contains public link"`.
- [ ] **Step 2:** Test in `search.test.ts`: trova per codice; per seriale scritto in minuscolo; per `printedSerial`; per `"4567"` contro il telefono `347 123 4567`; per una parte del nome.
- [ ] **Step 3:** Test e2e in `job.spec.ts`:
  - Apri la pratica, aggiungi la nota "Disco con testine bloccate": compare nella timeline.
  - Carica una foto (fixture jpg): compare la miniatura.
  - Cambia stato in "In diagnosi": il badge si aggiorna e nell'outbox c'è un'email per il cliente.
  - La ricerca ⌘K del seriale apre la pratica.
- [ ] **Step 4:** I test devono FALLIRE. Implementa. I test devono passare (PASS). Commit `feat(job): list, detail, notes, photos, status flow, email, whatsapp, search`.

### Task 10: Pagina pubblica e preventivo approvabile dal cliente

**Files:**
- Create: `src/server/quote.ts`, `src/app/s/[token]/page.tsx`, `actions.ts`, `src/components/job/quote-card.tsx` (lato operatore), `tests/unit/quote.test.ts`, `tests/e2e/public.spec.ts`

**Interfaces:**
- Consumes: `changeStatus`, `notify` (finto fino al Task 13: per ora `deps.notify`).
- Produces:
  - `sendQuote(db, {jobId, amountCents, description, byUserId}, deps)`: incrementa `quoteVersion`, imposta `quoteSentAt`, azzera `quoteResponse` e chiama `changeStatus(... to "preventivo_inviato", sendEmail true)`, usando `quoteTemplate` con `{{importo}}` e `{{link}}`.
  - `respondToQuote(db, {token, version, decision: "approve"|"reject", name, ip}, deps): { result: "ok"|"already"|"stale"|"not_found", job }`. `stale` se `version !== job.quoteVersion`. `already` se `quoteResponse` esiste già per questa versione: restituisce lo stesso esito, senza nuovi eventi né notifiche. `ok` scrive `quoteResponse {decision, name, ip, at, channel:"link", version}`, chiama `changeStatus(to approvato|rifiutato, byCustomer)` e `deps.notify(assegnatari, "Preventivo <approvato|rifiutato> · <code>")`.
  - `recordQuoteResponse(db, {jobId, decision, channel: "telefono"|"email"|"di_persona", byUserId}, deps)`.
  - Pagina `/s/[token]`: mostra logo/nome azienda, codice, workspace, dispositivo (tipo, marca, modello), una timeline degli stati con date (senza note) e i contatti dell'azienda. Se lo stato è `preventivo_inviato` mostra anche importo e descrizione, il campo "Nome e cognome" e i pulsanti "Approvo il preventivo" / "Rifiuto"; la versione viaggia in un campo hidden. Se il token non esiste: 404 con il messaggio "Pratica non trovata".
- [ ] **Step 1:** Test in `quote.test.ts`:
  - `"approve moves to approvato and notifies"`.
  - `"second approve returns already without new event or notify"`.
  - `"old version returns stale"`: si invia la v1, poi la v2, poi si risponde con v1.
  - `"reject moves to rifiutato"`.
  - `"operator manual response records channel"`.
  - `"unknown token not_found"`.
- [ ] **Step 2:** Test e2e in `public.spec.ts`:
  - La pagina pubblica non contiene il seriale né la password.
  - Il flusso di approvazione mostra "Grazie, abbiamo registrato la tua approvazione".
  - Una versione superata mostra "Il preventivo è stato aggiornato" e il nuovo importo.
- [ ] **Step 3:** I test devono FALLIRE. Implementa. I test devono passare (PASS). Commit `feat(quote): public status page and customer quote approval`.

### Task 11: Ricevuta PDF, etichette A4, invio ricevuta

**Files:**
- Create: `assets/fonts/Inter-Regular.ttf`, `Inter-SemiBold.ttf`, `src/pdf/fonts.ts`, `src/pdf/receipt.tsx`, `src/pdf/labels.tsx`, `src/domain/label-grid.ts`, `src/app/api/jobs/[id]/receipt/route.ts`, `src/app/api/jobs/[id]/labels/route.ts`, `tests/unit/pdf.test.ts`
- Modify: `next.config.ts` (`outputFileTracingIncludes` per `assets/fonts/**` sulle route `/api/jobs/*`); azioni della pagina pratica ("Stampa ricevuta", "Stampa etichette", "Invia ricevuta via email")

**Interfaces:**
- Produces:
  - `labelGrid(count: number): { page: number, xMm: number, yMm: number }[]`: A4 210×297, 2 colonne × 5 righe, cartellino 99×55 mm, margini di 6 mm in orizzontale e 11 mm in verticale, 10 cartellini per pagina.
  - `renderReceipt(db, jobId, opts: {copies: "entrambe"|"cliente"|"laboratorio"}): Promise<Buffer>`. Ogni copia occupa una o più pagine A4 con:
    - intestazione: nome, ragione sociale, P.IVA, sede, telefono, email;
    - titolo "Ricevuta di presa in carico — <workspace>", codice e data;
    - dati del cliente;
    - tabella dei dispositivi (tipo, marca/modello, capacità, identificativo, seriale letto se diverso);
    - problema dichiarato, accessori, condizioni visive, urgenza, modalità di ingresso;
    - condizioni del workspace, renderizzate con `custodyDays` e `workCopyDays`;
    - riga "Dichiaro di aver letto e accettato le condizioni e l'informativa privacy";
    - firma: l'immagine se firmata su schermo, altrimenti le righe "Firma del cliente" e "Firma per Dataflow";
    - piè di pagina "Copia cliente" / "Copia laboratorio".

    In fondo alla copia cliente c'è un tagliando ritagliabile con il codice e il QR di `baseUrl/s/<token>`, con la scritta "Segui lo stato della tua pratica". Mai la password.
  - `renderLabels(db, jobId): Promise<Buffer>`: un cartellino per dispositivo con codice pratica (grande), identificativo dispositivo, iniziale del cognome e nome del cliente, data, QR di `baseUrl/pratiche/<id>` e bordo tratteggiato come linea di taglio.
  - `GET /api/jobs/[id]/receipt?copie=entrambe|cliente|laboratorio` e `GET /api/jobs/[id]/labels` rispondono con `application/pdf` inline e richiedono sessione.
  - `?stampa=1` sulla pagina pratica apre la ricevuta in una nuova scheda.
  - "Invia ricevuta via email" manda la copia cliente in allegato.
- [ ] **Step 1:** Test:
  - `labelGrid(1)[0]` → `{page:0,xMm:6,yMm:11}`; `labelGrid(2)[1].xMm` → 105; `labelGrid(11)[10].page` → 1.
  - `renderReceipt` restituisce un Buffer che inizia con `%PDF`.
  - `renderLabels` per una pratica con 3 dischi restituisce un Buffer PDF.
  - Il testo della ricevuta non contiene la password: renderizza con `compress: false` (o un'opzione di debug equivalente) e cerca la stringa del secret.
- [ ] **Step 2:** I test devono FALLIRE. Implementa. I test devono passare (PASS).
- [ ] **Step 3:** Verifica a occhio: apri entrambi i PDF in locale e controlla allineamento, leggibilità a 100% e che i QR si leggano col telefono. Commit `feat(pdf): receipt with conditions, A4 cut-out labels`.

### Task 12: Firma (schermo, link, carta)

**Files:**
- Create: `src/server/signature.ts`, `src/components/job/signature-dialog.tsx`, `src/app/firma/[token]/page.tsx`, `actions.ts`, `tests/unit/signature.test.ts`, `tests/e2e/signature.spec.ts`

**Interfaces:**
- Produces:
  - `saveScreenSignature(db, {jobId, pngDataUrl, signerName}, byUserId|null)`: accetta solo `data:image/png;base64,`, decodificato al massimo 300 KB, `signerName` non vuoto. Salva l'attachment `firma` e scrive `job.signature = {mode:"schermo", attachmentId, signerName, at}`.
  - `createSignLink(db, jobId, deps): string`: `signToken` di 32 byte con scadenza a 14 giorni; invia un'email al cliente con il link `baseUrl/firma/<token>` e la ricevuta della copia cliente allegata.
  - `signByToken(db, {token, pngDataUrl, signerName, ip}): "ok"|"expired"|"used"|"not_found"`: alla riuscita annulla `signToken`.
  - `markPaperSigned(db, {jobId, scanAttachmentId?}, byUserId)` → `job.signature = {mode:"carta", scanAttachmentId?, at}`.
  - UI: il dialog usa `signature_pad` a tutta larghezza, col campo nome e i pulsanti "Cancella" / "Conferma" (`?firma=1` lo apre). Sulla pratica la card "Firma" ha tre azioni: "Firma su schermo", "Invia link per firmare", "Firmata su carta" (con caricamento facoltativo della scansione). La pagina pubblica `/firma/[token]` mostra il riepilogo, le condizioni (scorrevoli) e il pad.
- [ ] **Step 1:** Test unit:
  - Un data URL non PNG viene rifiutato.
  - Oltre 300 KB viene rifiutato.
  - Un nome vuoto viene rifiutato.
  - Token: il primo uso dà `ok`, il secondo `used`; con `now` oltre i 14 giorni dà `expired`.
  - `markPaperSigned` imposta mode `carta`.
- [ ] **Step 2:** Test e2e: firma su schermo dalla pratica (disegno con `page.mouse`); la ricevuta scaricata ha come content-type un PDF e la card mostra "Firmata su schermo da <nome>".
- [ ] **Step 3:** I test devono FALLIRE. Implementa. I test devono passare (PASS). Commit `feat(signature): on-screen, remote link, paper`.

### Task 13: PWA, push e notifiche al team

**Files:**
- Create: `src/app/manifest.ts`, `src/app/sw.ts`, `src/app/serwist/[path]/route.ts`, `src/app/~offline/page.tsx`, `public/icons/*` (192, 512, maskable-512, apple-touch-180, badge-72), `src/components/pwa/install-prompt.tsx`, `push-toggle.tsx`, `update-toast.tsx`, `src/server/push.ts`, `src/server/notify.ts`, `src/app/api/push/subscribe/route.ts`, `tests/unit/notify.test.ts`, `tests/e2e/pwa.spec.ts`
- Modify: `src/app/layout.tsx` (`SerwistProvider swUrl="/serwist/sw.js"`, metadata `appleWebApp`, `themeColor` via viewport); `src/server/deps.ts` (in `getDeps()`, `notify` diventa `(p) => notify(getDb(), p, { sendPush, mailer, baseUrl })`)

**Interfaces:**
- Produces:
  - `manifest()`: `name` "Dataflow CRM", `short_name` "Dataflow", `lang` "it", `start_url` "/", `display` "standalone", colori dal tema, icone (con `purpose:"maskable"`), `shortcuts`: "Nuova presa in carico RD" `/w/rd/nuova`, "Nuova presa in carico RE" `/w/re/nuova`, "Calendario" `/calendario`.
  - `sw.ts`: Serwist con `precacheEntries`, `skipWaiting`, `clientsClaim`, `navigationPreload`, `runtimeCaching: defaultCache` e fallback dei documenti a `/~offline` (esempio Serwist dalla doc ctx7). In più:
    - `push`: `showNotification(title, {body, icon:"/icons/192.png", badge:"/icons/badge-72.png", data:{url}, tag})`;
    - `notificationclick`: focalizza un client già aperto e lo porta su `url`, altrimenti `openWindow(url)`.
  - `sendPush(sub, payload): Promise<"ok"|"gone"|"error">` con web-push (`setVapidDetails("mailto:"+company.email, PUB, PRIV)`); le risposte 404 e 410 danno `gone`.
  - `notify(db, {userIds, title, body, url}, deps: {sendPush, mailer, baseUrl})`:
    - per ogni utente attivo invia la push a tutte le sue subscription se `notifyPush`, e cancella quelle `gone`;
    - invia l'email se `notifyEmail`, con oggetto = title e corpo = body + link.

    Non lancia mai eccezioni: gli errori vanno nel log.
  - `POST /api/push/subscribe` (subscription JSON) fa un upsert per endpoint; `DELETE` la rimuove. Entrambi richiedono sessione.
  - **Installazione:** con `beforeinstallprompt` (Android/desktop) compare il pulsante "Installa app"; su iOS Safari non in standalone compare un foglio con le istruzioni "Condividi → Aggiungi a Home", che spiega anche che serve per ricevere le notifiche. Il rifiuto viene ricordato per 30 giorni.
  - **Aggiornamento:** quando cambia il controller del service worker compare il toast "App aggiornata", con il pulsante "Ricarica".
  - **Push toggle** (nel profilo): chiede il permesso, si iscrive con `NEXT_PUBLIC_VAPID_PUBLIC_KEY` e mostra lo stato; su iOS non installata spiega perché non è disponibile.
  - Script `npm run vapid` = `web-push generate-vapid-keys`.
- [ ] **Step 1:** Test in `notify.test.ts` (`sendPush` e mailer finti):
  - Un utente con 2 subscription riceve 2 push e 1 email.
  - `notifyPush=false` → nessuna push.
  - Una subscription `gone` viene cancellata.
  - `sendPush` che lancia un errore non interrompe le email.
  - Un utente disattivato (bannato con il plugin admin) viene saltato.
- [ ] **Step 2:** Test e2e in `pwa.spec.ts` (desktop chromium, build di produzione):
  - `/manifest.webmanifest` ha `display` "standalone" e un'icona 512.
  - Dopo il login `navigator.serviceWorker.ready` si risolve con uno script `/serwist/sw.js`.
  - Andando offline (`context.setOffline(true)`) su una rotta mai visitata compare il testo di `/~offline` "Sei offline".
- [ ] **Step 3:** I test devono FALLIRE. Implementa. I test devono passare (PASS).
- [ ] **Step 4:** Verifica manuale, da riportare nel commit o nelle note del PR: Lighthouse "Installable" verde; push ricevuta su Android Chrome installato e su iPhone (iOS 16.4+) con la PWA installata; il clic sulla notifica apre la pratica. Commit `feat(pwa): manifest, serwist SW, offline, install, push notifications`.

### Task 14: Calendario unificato e feed ICS

**Files:**
- Create: `src/server/events.ts`, `src/domain/ics.ts`, `src/app/(app)/calendario/page.tsx`, `actions.ts`, `src/components/calendar/month-view.tsx`, `week-view.tsx`, `agenda-view.tsx`, `event-dialog.tsx`, `src/app/api/calendar/[token]/route.ts`, `tests/unit/ics.test.ts`, `tests/unit/events.test.ts`, `tests/e2e/calendar.spec.ts`
- Modify: pagina pratica (card "Appuntamenti" con "Aggiungi al calendario"; dopo il cambio a `pronto` il toast propone "Fissa il ritiro")

**Interfaces:**
- Produces:
  - `createEvent(db, input, byUserId, deps)`: notifica agli assegnatari "Nuovo appuntamento", escluso chi lo crea. `updateEvent`, `deleteEvent`.
  - `listEvents(db, {from, to, workspace?, userId?}): EventWithJob[]`: include gli eventi senza workspace e quelli degli altri workspace, a meno che non ci sia un filtro.
  - `buildIcs(events, calName): string`: RFC 5545 con righe CRLF, piegatura a 75 ottetti, `DTSTAMP`/`DTSTART`/`DTEND` in UTC (`...Z`); se `allDay`, `DTSTART;VALUE=DATE`; `UID` = `<id>@dataflow-crm`; `SUMMARY` = `[RD] titolo` (oppure `[RE]`, o nessun prefisso); `URL` = link alla pratica; escape di `,`, `;` e `\n`.
  - `GET /api/calendar/[token]` → `text/calendar` con gli eventi da −30 a +180 giorni assegnati all'utente del token (`user.icalToken`, generato al primo accesso al profilo; il profilo permette di rigenerarlo).
  - **Viste:** Mese (griglia con fino a 3 eventi per giorno più "+N"), Settimana (colonne orarie dalle 8 alle 20), Agenda (lista per giorno, default su mobile). Il colore viene dal workspace; c'è un filtro "Tutti / Solo miei / RD / RE"; un clic su un giorno apre il dialog di creazione con la data già compilata.
- [ ] **Step 1:** Test in `ics.test.ts`:
  - L'output inizia con `BEGIN:VCALENDAR\r\n`.
  - Un evento alle 2026-12-02 10:00 Europe/Rome dà `DTSTART:20261202T090000Z`.
  - Un evento allDay dà `DTSTART;VALUE=DATE:20261202`.
  - Un titolo con virgola viene scritto con `\,`.
  - Nessuna riga supera 75 ottetti.
- [ ] **Step 2:** Test in `events.test.ts`: il filtro per workspace e quello per utente funzionano; un intervallo esclude gli eventi esterni.
- [ ] **Step 3:** Test e2e: crea un evento dal calendario, lo vede nella vista Agenda; crea "Ritiro" dalla pratica e lo vede nel calendario con il link alla pratica.
- [ ] **Step 4:** I test devono FALLIRE. Implementa. I test devono passare (PASS). Commit `feat(calendar): unified calendar, job events, ICS feed`.

### Task 15: Impostazioni (admin) e profilo

**Files:**
- Create: `src/app/(app)/impostazioni/layout.tsx` (`requireAdmin`), `page.tsx` (azienda), `utenti/page.tsx`, `regole/page.tsx`, `condizioni/page.tsx`, `messaggi/page.tsx`, `actions.ts`, `src/server/users.ts`, `src/app/(app)/profilo/page.tsx`, `tests/e2e/settings.spec.ts`

**Interfaces:**
- Consumes: `getSettings` / `updateSettings`, l'API admin di Better Auth (`createUser`, `setRole`, `banUser` / `unbanUser`, `setUserPassword`; verifica i nomi con ctx7).
- Produces:
  - La Home "Oggi" non è più qui: passa al Task 15b (lista Da fare).
  - **Impostazioni** (tutte in Card con un solo "Salva" per pagina):
    - azienda: form dei campi `company`;
    - utenti: elenco, "Aggiungi" (nome, email, password temporanea, ruolo), disattiva/riattiva, reimposta password;
    - regole: elenco ordinabile per workspace; ogni regola ha select facoltativi (tipo, urgenza; niente categoria, vedi ruling T8), selezione multipla degli utenti e uno switch; un'anteprima "Una pratica NAS urgente andrebbe a: …" usa `matchAssignees`;
    - condizioni: textarea per RD e RE con anteprima PDF;
    - messaggi: per ogni stato lo switch email, l'oggetto, il corpo e il testo WhatsApp, con l'elenco delle variabili disponibili.
  - **Profilo:** nome, password, switch "Notifiche push" / "Notifiche email", `<PushToggle/>`, URL del calendario ICS con "Copia" e "Rigenera".
- [ ] **Step 1:** Test e2e:
  - L'operatore su `/impostazioni` riceve 403 ("Non hai i permessi").
  - L'admin crea un operatore; l'operatore fa login.
  - L'admin aggiunge la regola "NAS → operatore"; una nuova pratica NAS mostra l'operatore tra gli assegnatari.
  - La modifica del template "pronto" si ritrova nell'email in outbox.
- [ ] **Step 2:** I test devono FALLIRE. Implementa. I test devono passare (PASS). Commit `feat(settings): admin settings, users, rules, templates, profile`.

### Task 15b: Home "Da fare": attività, priorità, fissate

Aggiunta del 2026-12-02 (richiesta dell'utente): vedi la sezione "Lista Da fare" della spec.

**Files:**
- Create: `src/domain/priority.ts`, `src/server/tasks.ts`, `src/server/todo.ts`, `src/app/(app)/actions-todo.ts` (oppure `src/app/(app)/todo/actions.ts`), `src/components/today/todo-list.tsx`, `todo-row-job.tsx`, `todo-row-task.tsx`, `quick-add-task.tsx`, `src/components/job/tasks-card.tsx`, `src/lib/app-badge.ts`, `tests/unit/priority.test.ts`, `tests/unit/tasks.test.ts`, `tests/unit/todo.test.ts`, `tests/e2e/today.spec.ts`
- Modify: `src/db/schema.ts` più una nuova migrazione (`task`, `todo_pin`), `src/app/(app)/page.tsx` (Home = lista Da fare), `src/server/job-page.ts` (`tasks`), pagina pratica (card "Attività"), handler `push` del service worker (aggiorna il badge)

**Interfaces:**
- Consumes:
  - `listJobs` (`src/server/job-list.ts`, `assigneeId`);
  - `describeDevices` e `statusWhatsAppUrl` (`src/server/status.ts`);
  - `suggestedNext` e `isTerminal`;
  - `listEvents` (Task 14);
  - `fireNotify` (`src/server/jobs.ts`);
  - `formatDate` e `daysSince` (`src/lib/format.ts`; per i giorni di calendario in Europe/Rome servono un helper nuovo, `romeDay(date): "YYYY-MM-DD"`, e `calendarDaysBetween`).
- Produces:
  - Schema:
    - `task`: id, title (1–200), jobId? (FK job, on delete cascade), assigneeId, createdById, dueDate? (`YYYY-MM-DD`), doneAt?, doneById?, createdAt. Indici su (assigneeId, doneAt) e su (jobId).
    - `todo_pin`: id, userId, kind (`job` | `task`), refId, position, con unique(userId, kind, refId).
  - `rankTodo(items: TodoItem[], pins: Pin[], now: Date): { pinned: TodoItem[]; todo: TodoItem[]; waiting: TodoItem[] }`:
    - punteggio: urgenza emergenza +100, priorità +50; scadenza scaduta +80, oggi +60, domani +30; +2 per ogni giorno di calendario dall'ultimo cambio di stato (attività: dalla creazione), fino a +30;
    - le attività legate a una pratica ne ereditano l'urgenza;
    - a parità vince il `statusChangedAt` (o `createdAt`) più vecchio;
    - le pratiche in `preventivo_inviato` o `pronto` vanno in `waiting`, ordinate per giorni di attesa decrescenti;
    - le voci fissate vanno in `pinned` nell'ordine di `position`;
    - ogni voce ha `reasons: string[]`, per esempio "Emergenza", "Scade oggi", "Scaduta da 2 gg", "Ferma da 5 gg".
  - Attività (servizi in `src/server/tasks.ts`):
    - `addTask(db, {title, jobId?, assigneeId?, dueDate?}, byUserId, deps)`: notifica l'assegnatario solo se è diverso da chi la crea, con titolo "Nuova attività · <codice pratica | Promemoria>" e url della pratica o `/`.
    - `completeTask(db, id, byUserId, now)`: se l'attività è legata a una pratica, aggiunge alla timeline la nota "Attività completata: <titolo> (<nome>)".
    - `reopenTask`, `updateTask`.
    - `deleteTask`: solo l'autore, l'assegnatario o un admin.
    - Errori `UserError` in italiano.
  - Fissate:
    - `pinItem(db, userId, kind, refId)`: la nuova voce va in fondo alle fissate;
    - `unpinItem`;
    - `movePin(db, userId, pinId, "up"|"down")`.
  - `getTodo(db, userId, now): { todayEvents, pinned, todo, waiting, counts: Record<Workspace, number>, badgeCount }`:
    - ignora le fissate orfane (pratica terminale o non più assegnata, attività completata o cancellata);
    - `badgeCount` = numero di voci in pinned + todo che sono scadute, in scadenza oggi o di emergenza.
  - Server action: ognuna chiama `requireUser()`. Con un'attività si può agire solo se si è autore o assegnatario, o se si è admin.
  - UI Home (mobile-first, 375 e 1440, chiaro e scuro):
    - saluto e chip con i contatori per workspace;
    - "Oggi" (eventi), "In cima", "Da fare" e "In attesa del cliente (N)", quest'ultima chiusa di default;
    - riga pratica: codice con il colore del workspace, badge di urgenza, `describeDevices` e cliente abbreviato ("Mario R."), "Stato → prossimo: <suggestedNext>", i `reasons`, il numero di attività aperte. Un tocco apre la pratica; il menu "⋯" offre Fissa/Togli e Su/Giù (target da 44px);
    - riga attività: checkbox con etichetta accessibile, titolo, codice pratica, scadenza. Completandola compare un toast con "Annulla";
    - "+ Attività": titolo, chip Oggi/Domani/data, pratica opzionale (ricerca su `/api/search`), assegnatario (default: io);
    - stati vuoti curati, "Nuova presa in carico" sempre in vista.
  - Card "Attività" nella pagina pratica: checklist, aggiunta rapida con assegnatario e scadenza, attività completate in fondo.
  - Badge dell'app: `setAppBadge(badgeCount)` lato client al caricamento della Home, `clearAppBadge` se il conteggio è 0. Il service worker lo aggiorna alla `push` se il payload contiene `badge`. Se l'API non c'è, non si fa nulla.
- [ ] **Step 1:** Test in `priority.test.ts`:
  - un'emergenza viene prima di una standard;
  - una scaduta viene prima di una che scade oggi;
  - le fissate stanno in cima nell'ordine di `position`;
  - `preventivo_inviato` e `pronto` finiscono in waiting;
  - confine di mezzanotte: 2026-12-02T23:30Z equivale al 3 dicembre a Roma, quindi un'attività con dueDate 2026-12-03 risulta "Scade oggi";
  - un'attività legata a una pratica di emergenza eredita +100;
  - i `reasons` sono attesi in italiano.
- [ ] **Step 2:** Test in `tasks.test.ts` e `todo.test.ts`:
  - addTask notifica solo se l'assegnatario è un altro utente;
  - completeTask aggiunge la nota in timeline;
  - reopenTask funziona;
  - un utente non autorizzato non può cancellare;
  - getTodo mostra solo le pratiche assegnate a me ed esclude le terminali;
  - le fissate orfane vengono ignorate;
  - `badgeCount` è corretto.
- [ ] **Step 3:** Test e2e in `today.spec.ts`, su mobile e desktop:
  - l'operatore crea "Ordinare testina" per oggi e la trova in "Da fare";
  - la spunta la completa e la nota compare nella timeline della pratica;
  - "Fissa in cima" sposta la pratica in "In cima" e la posizione resta dopo il reload;
  - una pratica in "Preventivo inviato" compare in "In attesa del cliente";
  - l'admin assegna un'attività all'operatore, che la vede nella sua Home.
- [ ] **Step 4:** I test devono FALLIRE. Implementa. I test devono passare (PASS). Commit `feat(today): personal to-do home with priorities, tasks and pins`.

### Task 16: Rifinitura UX e accessibilità

**Files:**
- Modify: componenti esistenti; Create: `tests/e2e/a11y.spec.ts` (`@axe-core/playwright`)

- [ ] **Step 1:** Test e2e `a11y.spec.ts`: nessuna violazione axe `serious` o `critical` su login, Oggi, lista RD, nuova presa in carico, pratica, calendario, `/s/[token]`, sia in mobile sia in desktop.
- [ ] **Step 2:** Lancia il test: deve FALLIRE se ci sono violazioni. Correggi.
- [ ] **Step 3:** Passata manuale a 375 px e a 1440 px su ogni schermata:
  - skeleton durante i caricamenti;
  - stati vuoti;
  - messaggi d'errore in italiano chiaro;
  - focus visibile;
  - `inputMode="tel"` / `"email"`;
  - `autoComplete` sui campi cliente;
  - `enterKeyHint`;
  - nessuno scroll orizzontale;
  - tema scuro leggibile.

  Correggi ciò che non va. Lancia `npm test && npm run test:e2e`: tutto deve passare (PASS). Commit `fix(ux): accessibility and polish pass`.

### Task 17: Deploy su CloudPanel, backup, documentazione

**Prerequisiti, da chiedere all'utente prima di iniziare (sono azioni esterne):**
- il dominio (es. `crm.data-flow.pro`) e il record DNS;
- la conferma per creare il sito Node su CloudPanel come root (porta libera, es. 3048, verificata sul server);
- la conferma su cosa cancellare per liberare spazio;
- le credenziali SMTP, che si possono aggiungere anche dopo: senza, si usa l'outbox.

**Files:**
- Create: `scripts/deploy.sh`, `ecosystem.config.cjs`, `scripts/backup.mjs`, `docs/deploy.md`, `README.md`

**Interfaces:**
- Consumes: il modello `C:\Users\echo\Desktop\projects\office3d\scripts\deploy.sh` e `ecosystem.config.cjs` (tar via ssh, `.env` del server mai sovrascritto, `pm2 reload`, curl healthz).
- Produces:
  - `scripts/deploy.sh`:
    1. `npm ci && npm run build` in locale;
    2. assembla la cartella `release/` con `.next/standalone/*`, `.next/static` → `release/.next/static`, `public` → `release/public`, `drizzle/` e `assets/fonts`;
    3. `tar czf - -C release . | ssh $HOST "tar xzf - -C $DIR"`;
    4. `pm2 reload` oppure `start ecosystem.config.cjs`;
    5. `curl -fsS http://127.0.0.1:$PORT/api/healthz`.

    Valori: `HOST=${DEPLOY_HOST:-crm-dataflow}`, `DIR=${DEPLOY_DIR:-htdocs/<dominio>}`.
  - `ecosystem.config.cjs`: `name: "dataflow-crm"`, `script: "server.js"`, env `NODE_ENV=production`, `PORT`, `HOSTNAME=127.0.0.1`, `max_memory_restart: "400M"`. Il `.env` del server lo carica Next da `cwd`; verifica con ctx7 che lo standalone lo legga, altrimenti usa `node --env-file=.env`.
  - `scripts/backup.mjs`, da lanciare sul server con cron alle 03:15:
    - `VACUUM INTO` dentro `~/backups/crm-<YYYY-MM-DD>.sqlite`;
    - `tar.gz` di `${DATA_DIR}/uploads`;
    - rotazione: 7 backup giornalieri più 4 domenicali;
    - log di una riga.
- [ ] **Step 1:** Test locale dello standalone: `npm run build`; `node .next/standalone/server.js` con `DATA_DIR=./.release-check` → `curl http://127.0.0.1:3000/api/healthz` risponde `{"ok":true}`; verifica che `.next/standalone/node_modules` non contenga file `.node` (`find .next/standalone -name "*.node"` → vuoto).
- [ ] **Step 2:** Pulizia del server, con conferma dell'utente:
  - `ssh` sull'host, poi `du -sh ~/.npm ~/.cache /home/*/.npm /home/*/htdocs/*/.next 2>/dev/null | sort -h`;
  - presenta l'elenco all'utente e cancella solo ciò che approva;
  - registra `df -h /` prima e dopo.
- [ ] **Step 3:** Prepara il sito: CloudPanel Node site (root, `clpctl`), certificato Let's Encrypt, `.env` sul server (`chmod 600`) con i segreti nuovi (`BETTER_AUTH_SECRET`, `SECRETS_KEY`, VAPID), `PUBLIC_BASE_URL=https://<dominio>`, `@reboot pm2 resurrect`, crontab del backup.
- [ ] **Step 4:** `bash scripts/deploy.sh` deve stampare `{"ok":true}`. Crea l'admin con `npm run user:create` sul server (oppure con uno script JS incluso nella release). Login da telefono, installazione della PWA, push di prova, prima pratica di prova poi annullata.
- [ ] **Step 5:** Scrivi `docs/deploy.md` (server, percorsi, `.env`, deploy, backup e ripristino, rigenerazione VAPID, attivazione SMTP) e `README.md` (avvio in sviluppo, test, creazione utenti). Commit `chore(deploy): standalone deploy, pm2, backups, docs`.
