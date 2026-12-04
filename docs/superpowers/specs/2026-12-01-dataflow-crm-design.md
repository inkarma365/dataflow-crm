# Dataflow CRM — design e piano

## Context
Dataflow (data-flow.pro, Carta Francesco, Ferrara) fa recupero dati (HDD, SSD, RAID, NAS, server, USB/SD, smartphone) e riparazioni elettroniche. Oggi non c'è uno strumento unico per registrare i dispositivi in ingresso, avvisare chi ci lavora, tenere il cliente aggiornato e stampare la ricevuta con le condizioni. Serve un CRM **essenziale ma completo**, UX curatissima, usato da **2-3 persone** (ruoli: admin, operatore), installabile come **PWA fatta a regola d'arte**, frontend **shadcn/ui**.

### Obiettivi
- Due **workspace** separati: *Recupero dati* (RD) e *Riparazioni* (RE); **calendario unificato**.
- **Scheda di presa in carico** veloce, seriale **obbligatorio** e senza doppioni.
- **Notifiche**: team (push + email, automatiche, secondo regole di assegnazione); cliente (email automatica a ogni cambio stato + WhatsApp con **un clic** dell'operatore via `wa.me`).
- **Ricevuta** stampabile / PDF via email con condizioni d'uso del workspace, firma su schermo **o** su carta.
- Note sulla pratica, foto, storico del dispositivo.

### Non-obiettivi
Fatturazione, magazzino ricambi, multi-sede, permessi granulari, WhatsApp API Meta (predisposto solo come template di messaggio), app native/store.

### Anti-obiettivi
Campi inutili, form lunghi, schermate di configurazione complesse, dipendenze cloud per dati clienti.

## Approcci considerati
- **A. Next.js + shadcn + SQLite su CloudPanel (scelto)** — un processo Node come Office3D, DB in un file, tutta la logica (regole, PDF, push) in codice.
- B. Vite + PocketBase — meno codice, ma logica custom negli hook e due processi.
- C. Supabase cloud — niente server, ma dati clienti esterni, costo mensile, PDF/push scomodi.

## Stack (doc verificate con ctx7, dic 2026)
Next.js 16 App Router (Turbopack) · React 19 · TypeScript · Tailwind v4 · **shadcn CLI v4** (`npx shadcn@latest init --template next`) · TanStack Table (pattern data-table shadcn) · react-hook-form + zod · **Drizzle + `node:sqlite`** (driver `drizzle-orm/node-sqlite`, nessun modulo nativo) · **Better Auth** (`drizzleAdapter(db,{provider:"sqlite"})`, email+password, plugin `admin`) · **Serwist** (`@serwist/turbopack`: route `app/serwist/[path]/route.ts` + `app/sw.ts` + `SerwistProvider`) · **web-push** (VAPID) · nodemailer (SMTP) · **@react-pdf/renderer** (ricevuta + etichetta, unico template per stampa ed email) · `qrcode` · `signature_pad` · date-fns (locale it) · foto ridimensionate nel browser (canvas → webp max 1600px), nessun sharp.

Progetto: `C:\Users\echo\Desktop\projects\CRM-recupero` (git locale). Build in locale (`output: "standalone"`, solo dipendenze pure JS) e upload sul server (Node 22.23). Lingua UI: italiano.

## Modello dati (Drizzle, SQLite)
- `user`/`session`/`account` (Better Auth) + `role` (`admin`|`operatore`), preferenze notifica (push, email).
- `customer`: tipo (privato/azienda), nome, ragione sociale, CF/P.IVA (opz.), telefono (WhatsApp), email, indirizzo (opz.), consenso privacy (data), note.
- `device` (**identità fisica**): tipo, marca, modello, capacità, `serial` normalizzato (trim, upper, senza spazi) **UNIQUE** (seriale reale o `DF-` di sistema), `serial_generated` bool, `printed_serial` (seriale letto sul dispositivo quando differisce dall'identificativo, indicizzato). Un dispositivo che torna riusa il record → storico.
- `job` (pratica): `code` progressivo per workspace/anno (`RD-2026-0001`, `RE-2026-0001`), workspace, customer, stato, urgenza (standard/priorità/emergenza), categoria/sintomi, descrizione, dati prioritari (RD), password/cifratura (RD), supporto di destinazione (RD), accessori, condizioni visive, ingresso (banco/corriere + tracking), preventivo (importo, stato), `linked_job_id` (PCB ↔ recupero), `public_token`, firma (png, nome, timestamp, modalità schermo/carta, scansione), created_by.
- `job_device` (N:M, con `position` es. "Disco 2 di 4" per NAS/RAID).
- `job_assignee`, `note` (interne, autore, timestamp), `attachment` (foto/scansioni), `status_event` (da→a, chi, quando, email inviata, WhatsApp cliccato).
- `event` (calendario): titolo, tipo (consegna, ritiro, appuntamento, scadenza, promemoria), inizio/fine/giornata intera, workspace (nullable), job (nullable), assegnatari.
- `assignment_rule`: workspace, condizioni (tipo dispositivo, categoria, urgenza — tutte opzionali), utenti destinatari, ordine; fallback "tutti".
- `push_subscription`, `setting` (dati azienda, condizioni per workspace, template email/WhatsApp per stato, durata custodia).

## Decisioni dell'utente
Notifiche a team + cliente · WhatsApp al cliente con un clic (`wa.me`) · team di 2-3 persone (admin/operatore) · riparazioni: PCB HDD/SSD, schede PC/notebook, console/smartphone, elettronica varia · bozza condizioni scritta da me, riviste da loro · firma su schermo **e** su carta · shadcn + PWA a regola d'arte · approccio A · si parte da zero (nessun import) · etichette su **foglio A4 normale con stampante normale** · preventivo approvabile dal **cliente via link** · spazio server: **liberare cache npm/build** sul server.

## Regole chiave
- **Seriale**: campo obbligatorio. Digitando `0000` o premendo "Nessun seriale" il sistema genera `DF-000123` (sequenza dedicata, mai riusata) e propone la stampa etichetta. Se il seriale esiste già: avviso inline con link alle pratiche precedenti e scelta **"è lo stesso dispositivo"** (riuso record, storico) oppure **"è un altro dispositivo"** → *(mia scelta)* il sistema assegna un codice `DF-` come identificativo univoco e conserva il seriale letto in `device.printed_serial` (indicizzato per la ricerca, non unico). Il vincolo UNIQUE è su `device.serial` (identificativo di sistema) → nessun doppione possibile.
- **Stati** (uguali nei due workspace): Preso in carico → In diagnosi → Preventivo inviato → Approvato / Rifiutato → In lavorazione → Pronto (ritiro/spedizione) → Riconsegnato; più Annullato. *(Mia scelta)* Transizioni libere (avanti/indietro) con il "prossimo passo" suggerito come pulsante primario; da Rifiutato si va a Pronto (restituzione senza intervento). Lo **stato della pratica è l'unica fonte di verità**; il preventivo ha solo importo, descrizione, data invio, data/canale risposta. A ogni cambio: `status_event`, email automatica al cliente (template per stato, disattivabile per singolo cambio), pulsante "Avvisa su WhatsApp" (`https://wa.me/<tel>?text=…`).
- **Preventivo dal cliente**: nell'email "Preventivo inviato" e sulla pagina pubblica il cliente vede importo e descrizione e preme **Approvo / Rifiuto** (conferma + nome, registrati con timestamp e IP); la pratica passa di stato da sola e il team riceve push + email. L'operatore può sempre registrare la risposta a mano (canale: telefono/email/di persona).
- **Assegnazione** *(mia scelta)*: valgono **tutte** le regole che corrispondono (unione dei destinatari); nessuna corrisponde → tutti gli utenti attivi. Le regole si valutano alla creazione; se cambiano tipo/categoria/urgenza si rivalutano e si notificano solo i nuovi assegnatari. Il ripiego su "tutti gli utenti attivi" vale solo alla creazione: se alla rivalutazione nessuna regola corrisponde, restano gli assegnatari attuali (ruling del 2026-12-02). Riassegnazione manuale sempre possibile (notifica al nuovo).
- **Password/cifratura del cliente (RD)** *(mia scelta)*: cifrate a livello applicativo (AES-256-GCM, chiave in env), mostrate solo con clic "Mostra" (registrato), cancellate automaticamente a Riconsegnato/Annullato, mai in ricevuta, email o pagina pubblica.
- **Pagina pubblica** `/s/[token]`: stato, codice, tipo dispositivo, date; nessun dato sensibile. QR sulla ricevuta.
- **Firma**: su schermo (signature_pad) al banco; per corriere link `/firma/[token]` via email; su carta → spunta "firmato su carta" + foto scansione.

## Lista Da fare (aggiunta del 2026-12-02)
Scelte dell'utente:
- l'ordine è automatico, ma ogni operatore può **fissare in cima** le voci che vuole;
- oltre alle pratiche ci sono le **attività**: legate a una pratica ("ordinare testina", "richiamare cliente") o **libere** (promemoria personali);
- la lista **è la Home**.

**Attività** (`task`):
- titolo, pratica opzionale, assegnatario (di default chi la crea), scadenza opzionale (giorno);
- si completano e si riaprono;
- assegnarla a un altro utente gli invia una notifica;
- se è legata a una pratica, il completamento compare nella timeline della pratica.

**Fissate** (`todo_pin`, per utente):
- sono riordinabili (trascinamento, oppure su/giù dal menu);
- una pratica fissata sparisce da sola quando diventa terminale o non è più assegnata all'utente.

**Ordine manuale** (`todo_order`, per utente; richiesta dell'utente del 2026-12-04):
- le schede di "In cima" e di "Da fare" si trascinano dalla maniglia (mouse, dito o tastiera); ogni lista si riordina al suo interno, per fissare una voce resta "Fissa in cima";
- appena si riordina "Da fare", l'ordine scelto prevale sulla priorità; "Ordine automatico" lo cancella;
- una voce arrivata dopo l'ultimo riordino si inserisce sopra la prima voce che ha punteggio più basso del suo, così un'emergenza nuova non finisce in fondo;
- "In attesa del cliente" e gli appuntamenti non si riordinano.

**Priorità** *(mia scelta)*:
- punteggio:
  - urgenza: emergenza +100, priorità +50;
  - scadenza: scaduta +80, oggi +60, domani +30;
  - +2 per ogni giorno dall'ultimo cambio di stato, fino a un massimo di +30;
- la scadenza di una pratica è il suo prossimo evento collegato; quella di un'attività è la sua data;
- l'attività legata a una pratica ne eredita l'urgenza;
- a parità vince la voce ferma da più tempo;
- giorni e scadenze si contano per giorni di calendario Europe/Rome;
- le pratiche in "preventivo inviato" e "pronto" vanno in "In attesa del cliente", ordinate per giorni di attesa.

**Ogni riga di pratica** mostra:
- codice (colore del workspace), urgenza, dispositivo in breve e cliente abbreviato;
- stato → prossimo passo;
- il **perché** è in alto ("scade oggi", "emergenza", "ferma da N gg");
- quante attività sono aperte.

**Badge sull'icona della PWA** (Badging API): conta le voci scadute, di oggi e di emergenza.

## Schermate (shadcn, mobile-first, sidebar su desktop / bottom bar su PWA mobile)
- **Oggi** (home) = **lista "Da fare" personale** di chi è loggato (aggiunta del 2026-12-02, richiesta dell'utente). In alto ci sono gli appuntamenti di oggi. Poi vengono le voci **fissate in cima** dall'operatore, nell'ordine che sceglie lui. Poi "Da fare", in **ordine automatico di priorità**: pratiche non terminali assegnate a me più le mie **attività** aperte. Infine "In attesa del cliente" (preventivo inviato, pronto), chiusa di default, con sollecito WhatsApp. "Nuova presa in carico" resta sempre in vista. Vedi la sezione "Lista Da fare".
- **Workspace** `/w/rd`, `/w/re`: tabella con filtri per stato/assegnatario/urgenza, contatori per stato.
- **Nuova presa in carico**: Cliente (cerca/crea inline) → Dispositivo/i (seriale con verifica live) → Problema (chip di sintomi per tipo) → Salva / Salva e stampa / Salva e firma. Campi e sintomi dipendono dal workspace e dal tipo (RD: HDD, SSD, NAS, RAID, USB/SD, Smartphone, Server, Altro; RE: PCB HDD/SSD, Scheda PC/notebook, Console, Smartphone/tablet, Elettronica varia).
- **Pratica**: intestazione con stato e azioni, dispositivi, problema, preventivo, timeline (note + cambi stato), foto (fotocamera da PWA), documenti (ricevuta, etichetta), pratiche collegate.
- **Calendario** unificato: mese/settimana/agenda, colore per workspace, filtro per persona; feed **ICS** per utente (abbonamento su Google/Apple Calendar).
- **Clienti**: elenco + scheda con tutte le pratiche.
- **Ricerca globale** (⌘K / icona): codice pratica, seriale, nome, telefono. Scansione QR dell'etichetta con la fotocamera → apre la pratica.
- **Impostazioni** (admin): azienda, utenti, regole di assegnazione, condizioni per workspace, template messaggi. Personali: notifiche, attiva push su questo dispositivo.

## PWA
`app/manifest.ts` (nome, icone 192/512/maskable, `display: standalone`, theme color, shortcuts "Nuova presa in carico"/"Calendario"), Serwist con precache + `defaultCache` + fallback `/~offline`, handler `push`/`notificationclick` che apre la pratica, banner di installazione (Android `beforeinstallprompt`, istruzioni iOS "Aggiungi a Home" necessarie per push su iOS), apple-touch-icon e splash, aggiornamento SW con avviso "Nuova versione".

## Documenti
- **Ricevuta** (A4, @react-pdf): intestazione azienda (P.IVA, sede, contatti), codice + QR, data, cliente, dispositivi con seriali, problema dichiarato, accessori, condizioni visive, urgenza, **condizioni d'uso del workspace**, consenso privacy, firma (immagine o righe per carta, due copie).
- **Etichette** su **A4 normale**: *(mia scelta)* foglio con griglia di cartellini da ritagliare (uno per dispositivo della pratica: codice pratica, identificativo dispositivo/`DF-`, cliente abbreviato, data, QR che apre la pratica), con linee di taglio; si fissano al dispositivo con nastro/bustina. In più un tagliando ritagliabile in fondo alla copia cliente della ricevuta con codice + QR della pagina pubblica.
- **Bozza condizioni** (da far rivedere a un legale), RD: esito non garantibile prima dell'analisi; diagnosi e preventivo scritto prima di procedere, si procede solo con approvazione; il supporto può subire ulteriori danni durante l'intervento; riservatezza e trattamento dati solo per l'esecuzione; consegna dei dati su supporto indicato/fornito; cancellazione della copia di lavoro dopo X giorni dalla riconsegna; custodia e ritiro entro X giorni, poi oneri/smaltimento; foro come da condizioni del sito. RE: analoghe, più nessuna garanzia sui dati presenti nel dispositivo, ricambi e garanzia sull'intervento.

## Fasi di implementazione
1. Scaffold (create-next-app + shadcn init), Drizzle schema + migrazioni, Better Auth + seed admin, layout shell (sidebar/bottom bar), PWA base.
2. Clienti, pratiche, dispositivi con logica seriale, note, foto, ricerca.
3. Stati + timeline, email al cliente (nodemailer), WhatsApp un clic, pagina pubblica.
4. Ricevuta PDF + condizioni + firma (schermo/link/carta) + etichetta.
5. Regole di assegnazione, push (web-push + SW), email al team, preferenze.
6. Calendario + feed ICS + eventi collegati alle pratiche.
7. Impostazioni, rifinitura UX, deploy su CloudPanel (Node site, pm2, `scripts/deploy.sh` + `ecosystem.config.cjs` sul modello di `C:\Users\echo\Desktop\projects\office3d\scripts\deploy.sh` e `ecosystem.config.cjs`): prima **liberare spazio** sul server (cache npm/pnpm, vecchie build `.next`, `node_modules` orfani — verificare con `du` e chiedere conferma prima di cancellare); build in locale e upload dell'output `standalone` per non riempire il disco; backup notturno SQLite (`sqlite3 .backup`) + uploads con rotazione (7 giornalieri, 4 settimanali); foto compresse a webp.

## Verifica
- Vitest: normalizzazione/unicità seriali e generazione `DF-`, numerazione pratiche, valutazione regole di assegnazione, rendering template.
- Playwright (viewport mobile e desktop): login → nuova presa in carico con seriale duplicato e `0000` → stampa ricevuta → cambio stato (email in Mailpit/SMTP di test) → pagina pubblica.
- Lighthouse PWA/installabilità; push reale su Android Chrome e iPhone installato; stampa reale ricevuta ed etichetta.

## Da sistemare prima/durante il deploy
- Dominio (es. `crm.data-flow.pro` → record DNS verso cloud.inkarma.it).
- Credenziali SMTP della casella Dataflow (in sviluppo: Mailpit locale).
- Spazio disco del server (~95%): pulizia cache npm/build (fase 7). Consigliato in futuro una copia dei backup fuori dal server.

## Lasciato al builder
Numerazione esatta dei codici, permessi operatore vs admin (operatore: tutto tranne impostazioni/utenti), dettaglio dei chip di sintomi per tipo, layout del calendario, testi dei template, palette (sobria, coerente col tono "tecnico e rassicurante" del sito).
