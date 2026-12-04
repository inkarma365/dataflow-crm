# 03 — Design UX: indirizzo con autocompletamento e spedizioni Paccofacile

Documento di design. Non contiene codice di produzione e non modifica il repo.
Data: 2026-12-04. Fonti: mappa del codice al commit 57f98b2, `2026-12-04-google-places-ricerca.md`, spec CRM 2026-12-01, componenti reali in `src/components/{intake,job,customer,settings}`, `globals.css`, skill `paccofacile-api` con `risposte-verificate.md`.

> **Precedenza:** per wireframe, microcopy, stati visivi e accessibilità questo documento è la fonte di verità. Dove diverge dalla spec tecnica `2026-12-04-spedizioni-indirizzi-design.md` o dal piano `docs/superpowers/plans/2026-12-04-spedizioni-indirizzi.md` (credenziali in una chiave separata, marcatori `saveStartedAt`/`buyStartedAt`, email "Ritiro prenotato" all'acquisto, placeholder dei template solo a sostituzione semplice senza blocchi condizionali come `{{#etichetta}}`), valgono la spec e il piano.

Metodo (skill frontend-design): piano → revisione contro il brief → critica. Il brief vince sull'identità visiva: qui si estende il design system esistente e non se ne crea uno nuovo.

---

## 0. Piano, revisione e critica

### 0.1 Soggetto, pubblico, compito

- **Soggetto:** un laboratorio di Ferrara che riceve hard disk, SSD e schede per corriere e li rimanda indietro.
- **Pubblico:** 2-3 operatori, spesso al banco e da telefono (PWA a 375 px), con le mani occupate dal pacco.
- **Compito primario:** prenotare un corriere senza uscire dalla pratica e senza un form lungo. Dopo, sapere in un colpo d'occhio dov'è ogni pacco.

### 0.2 Token: nessun colore nuovo

Si riusano solo i token di `globals.css`.

| Ruolo | Token | Uso nelle nuove schermate |
|---|---|---|
| Superficie | `--background`, `--card`, `--muted` | card Spedizioni, righe corriere, riquadri info `bg-muted/30` |
| Testo | `--foreground`, `--muted-foreground` (0.52, AA) | prezzi, date; testo secondario |
| Accento unico | `--brand` teal | tratto percorso della "rotta", azione primaria, badge "Verificato" |
| Workspace | `--ws-rd` blu, `--ws-re` ambra | solo codice pratica, come oggi |
| Errore | `--destructive` | errori API, credito insufficiente |

Gli stati della spedizione riusano le tinte pill di `status-badge.tsx` (`bg-<hue>-500/12 text-<hue>-700 dark:text-<hue>-300` + pallino). Le tinte sono scelte per non confondersi con il blu del workspace RD (vedi §5.3).

Tipografia: Geist Sans per tutto. Geist Mono solo per tracking e codici (come oggi). Importi con `tabular-nums`. Nessun peso o famiglia nuova.

### 0.3 Il punto memorabile: la "rotta"

Tutto il resto è sobrio. L'unico elemento con carattere è la **rotta**: una linea orizzontale tra due estremi con nome, Cliente e Laboratorio. Ha tre tappe: Prenotata, In viaggio e Consegnata. Il tratto già percorso è in `--brand` e un'icona `Truck` segna la posizione attuale.

- Compare nella card Spedizioni della pratica, in versione grande.
- Compare in ogni riga dell'elenco Spedizioni, in versione mini (solo linea e icona).
- Risponde alla domanda che conta ("dov'è il pacco?") senza leggere testo. La direzione dice anche se è un ritiro (cliente verso laboratorio) o un ritorno (laboratorio verso cliente).

La scelta del corriere invece resta sobria: un `RadioGroup` di righe ordinate per prezzo, con la **data di ritiro in prima colonna**. Per un ritiro conta "quando passa" più del nome del corriere.

### 0.4 Revisione contro il brief (cosa ho cambiato)

1. *Prima idea:* scelta del corriere come griglia di card con logo grande. **Scartata:** è il kit di card SaaS, a 375 px ne entrano due e i loghi non sono nostri asset. **Ora:** righe a tutta larghezza, data a sinistra e prezzo a destra.
2. *Prima idea:* wizard a 4 passi per il ritiro (colli, corriere, costi, conferma). **Scartata:** contraddice "semplice e immediato" e l'anti-obiettivo dei form lunghi. **Ora:** un solo foglio con valori già compilati. Colli, assicurazione e costi sono righe riassuntive che si aprono solo se servono.
3. *Prima idea:* acquisto del ritiro dentro l'intake. **Scartata** (motivi in §3.1). **Ora:** "Salva e richiedi ritiro" e conferma su un foglio con quotazione già calcolata.
4. *Prima idea:* "In transito/Consegnata" aggiornati in automatico. **Ridimensionata:** l'API Paccofacile non documenta stati di tracking né webhook (`acquisto-ed-etichette.md` §6). **Ora:** gli stati automatici arrivano fino a "Pronta per il ritiro". "In viaggio" si deduce da data di ritiro passata e tracking presente. "Consegnata" si segna con un tocco, o da sola con un cambio di stato della pratica (§5.4).

### 0.5 Critica finale (lo specchio di Chanel)

Tolto: icone corriere colorate, contatore animato del credito, tooltip di spiegazione su ogni campo, una terza azione nel toast di "Pronto". Restano un solo accento e una sola animazione: l'icona `Truck` scorre sulla rotta quando cambia stato, ed è disattivata con `prefers-reduced-motion`.

---

## 1. Principi (5)

1. **Già compilato, mai chiesto due volte.** Indirizzo da Google, collo dal tipo di dispositivo, mittente dalle impostazioni, costo dalla regola di default. L'operatore conferma e non digita.
2. **I soldi si muovono solo con un tocco esplicito che dice la cifra.** Il bottone d'acquisto riporta sempre l'importo ("Paga 6,79 € e prenota"). Il credito viene controllato prima e mai dopo.
3. **Ogni stato dice cosa fare dopo.** Una spedizione "Da pagare" mostra "Paga ora". Un'etichetta in preparazione mostra l'attesa e "Riprova ora". Nessuno stato è un vicolo cieco.
4. **Il servizio esterno può mancare, la pratica no.** Se Google o Paccofacile non rispondono si inserisce l'indirizzo a mano e si salva la pratica. La spedizione resta in bozza e si riprende dopo.
5. **Interno è interno.** Costo reale, margine e credito non escono mai dalla UI operatore. Il cliente vede corriere, data, fascia e tracking.

---

## 2. Feature 1: indirizzo con autocompletamento

### 2.1 Modello visivo

Un componente `AddressField` usato in tre posti:
- `NewCustomerForm` dell'intake;
- `CustomerEditDialog`, al posto dell'`Input` indirizzo a `customer-edit-dialog.tsx:179`;
- impostazioni Spedizioni, per l'indirizzo del laboratorio.

Campi strutturati: `via`, `civico`, `cap`, `città`, `provincia` (sigla, 2 lettere), `nazione` (default IT), `citofono / note per il corriere`. Più due campi interni: `fonte` (`google` | `manuale`) e `placeId`. Il vecchio `address` testuale resta come stringa formattata e derivata, per la ricevuta PDF e per i dati legacy.

Stati del componente:

| Stato | Quando | Aspetto |
|---|---|---|
| Vuoto | nessun indirizzo | un solo input "Indirizzo" con icona `MapPin` |
| Ricerca | almeno 3 caratteri, debounce 300 ms | popover con suggerimenti cmdk e attribuzione Google in fondo |
| Verificato | scelto un suggerimento e tutti i campi obbligatori pieni | riepilogo su 2 righe, badge `Verificato` (teal, icona `BadgeCheck`), link "Modifica" |
| Da completare | scelto un suggerimento ma manca il civico o il CAP | campi aperti, il campo mancante ha il focus e un messaggio |
| Inserito a mano | scelto "Inserisci a mano", o modificati via, CAP, città o provincia dopo la verifica | campi aperti, badge `Inserito a mano` (neutro, icona `PenLine`) |
| Non disponibile | offline, errore API o chiave assente | input disattivato con messaggio, campi aperti in modalità manuale |

Regola sul badge: modificare **civico** o **citofono** dopo la verifica mantiene "Verificato", perché Google spesso non restituisce il civico. Modificare via, CAP, città o provincia passa a "Inserito a mano".

### 2.2 Wireframe mobile (375 px)

**a) Ricerca con suggerimenti**

```
┌─────────────────────────────────────┐
│ Indirizzo                           │
│ ┌─────────────────────────────────┐ │
│ │ ⌖ via giovecca 47|            ✕ │ │  h-11
│ └─────────────────────────────────┘ │
│ ┌─────────────────────────────────┐ │
│ │ ⌖ Corso della Giovecca, 47      │ │  riga h-11
│ │   44121 Ferrara FE              │ │
│ │─────────────────────────────────│ │
│ │ ⌖ Corso della Giovecca          │ │
│ │   Ferrara FE                    │ │
│ │─────────────────────────────────│ │
│ │ ⌖ Via Giovecca                  │ │
│ │   Cento FE                      │ │
│ │─────────────────────────────────│ │
│ │ ✎ Inserisci a mano              │ │  sempre ultima
│ │─────────────────────────────────│ │
│ │                    Google Maps  │ │  attribuzione, non tabbabile
│ └─────────────────────────────────┘ │
└─────────────────────────────────────┘
```

- La prima riga è il testo principale (`mainText`) in `font-medium`, la seconda il secondario in `text-muted-foreground text-xs`. La parte digitata è evidenziata in grassetto, come fa cmdk.
- "Inserisci a mano" c'è sempre, anche senza risultati.
- L'attribuzione è il logo "Google Maps" self-hosted, alto 16 px, a destra, con `translate="no"` (vincolo da `2026-12-04-google-places-ricerca.md` §5). Le policy non chiedono "Powered by Google" per le nuove integrazioni: si usa "Google Maps", ammesso e più corto.

**b) Verificato (stato a riposo)**

```
┌─────────────────────────────────────┐
│ Indirizzo                [Modifica] │
│ ┌─────────────────────────────────┐ │
│ │ Corso della Giovecca 47         │ │
│ │ 44121 Ferrara (FE)              │ │
│ │ ✓ Verificato                    │ │  pill teal h-6
│ └─────────────────────────────────┘ │
│ Citofono o note per il corriere     │
│ ┌─────────────────────────────────┐ │
│ │ Scala B, citofono Rossi         │ │
│ └─────────────────────────────────┘ │
└─────────────────────────────────────┘
```

Il campo citofono resta sempre visibile perché è l'unico che Google non conosce. Gli altri campi si vedono con "Modifica" (`Collapsible`).

**c) Da completare (manca il civico)**

```
┌─────────────────────────────────────┐
│ Indirizzo                           │
│ ┌──────────────────────┐ ┌────────┐ │
│ │ Via Bologna          │ │ |      │ │  civico: focus,
│ └──────────────────────┘ └────────┘ │  bordo destructive
│  Via                       Civico   │
│  ⚠ Google non ha il civico:         │
│    aggiungilo. Senza civico scrivi  │
│    SNC.                             │
│ ┌──────┐ ┌───────────────┐ ┌──────┐ │
│ │44124 │ │ Ferrara       │ │ FE   │ │
│ └──────┘ └───────────────┘ └──────┘ │
│  CAP      Città             Prov.   │
│ Nazione  [Italia            ▾]      │
│ Citofono o note per il corriere     │
│ [                                 ] │
└─────────────────────────────────────┘
```

Griglia: via e civico in proporzione 3:1; CAP, città e provincia in proporzione 1:2:0,7. Su desktop tutto sta in due righe.

**d) Inserito a mano / non disponibile**

```
┌─────────────────────────────────────┐
│ Indirizzo            ✎ Inserito a   │
│                        mano         │
│ ⓘ Suggerimenti non disponibili.     │  solo se offline/errore
│   Inserisci l'indirizzo a mano.     │
│ [Via              ] [Civico]        │
│ [CAP ] [Città          ] [Pr]       │
│ ...                                 │
└─────────────────────────────────────┘
```

### 2.3 Wireframe desktop (dialog cliente, `sm:max-w-lg`)

```
┌──────────────── Modifica cliente ─────────────────┐
│ Nome           [Mario Rossi                     ] │
│ Telefono       [347 …        ] Email [m@…       ] │
│ Indirizzo                                         │
│ ┌───────────────────────────────────────────────┐ │
│ │ Corso della Giovecca 47, 44121 Ferrara (FE)   │ │
│ │ ✓ Verificato                       Modifica   │ │
│ └───────────────────────────────────────────────┘ │
│ Citofono o note per il corriere [Scala B       ] │
│                                                   │
│                          [Annulla]  [Salva]       │
└───────────────────────────────────────────────────┘
```

### 2.4 Comportamento

- **Ricerca:** parte da 3 caratteri, con debounce di 300 ms, `includedRegionCodes: ["it"]` e lingua `it`. Un session token UUID per ricerca si chiude con il Place Details (`2026-12-04-google-places-ricerca.md` §2).
- **Tastiera:** ↑↓ per muoversi, Invio per scegliere, Esc per chiudere il popover e lasciare il testo. **Invio nel combobox non invia il form** dell'intake e non crea il cliente: oggi `NewCustomerForm` usa Invio per creare (`customer-picker.tsx:226`). Il combobox deve fermare l'evento.
- **Dopo la scelta:** spinner nel campo per circa 300 ms mentre arrivano i dettagli. Poi riempimento dei campi. Se mancano civico o CAP, apertura automatica con focus sul primo campo vuoto.
- **Incolla:** incollando un indirizzo intero si avvia subito la ricerca, senza attendere il debounce.
- **Offline (`navigator.onLine === false`) o errore 4xx/5xx:** nessun popover vuoto. Messaggio inline e campi aperti in modalità manuale. Si riprova da soli alla prossima digitazione quando torna la rete.
- **Chiave non configurata:** il componente nasce in modalità manuale, senza messaggi d'errore per l'operatore. L'avviso è per l'admin in Impostazioni.
- **Obbligatorietà:** l'indirizzo resta facoltativo per il cliente. Diventa obbligatorio, con via, civico, CAP, città e provincia, solo quando si chiede un ritiro o una spedizione. L'errore compare lì, non nel form cliente.
- **Verifica leggera in manuale (opzionale):** all'uscita dal CAP si chiama `locality/validation` di Paccofacile con CAP e città. Se non corrispondono compare un avviso non bloccante: "CAP e città non corrispondono. Controlla prima di spedire."

### 2.5 Nell'intake

`NewCustomerForm` oggi ha 4 campi. Si aggiunge **solo** `AddressField`, dopo email, con l'etichetta "Indirizzo (per le spedizioni)". Il citofono si vede solo dopo la scelta.

Cliente esistente senza indirizzo e ritiro richiesto: il blocco Ritiro (§3.2) mostra l'`AddressField` inline. L'indirizzo si salva sul cliente al salvataggio della pratica.

---

## 3. Feature 2a: ritiro alla creazione della pratica

### 3.1 Decisione: "Salva e richiedi ritiro", non acquisto inline

Si sceglie un **ibrido**. Nell'intake si preparano i dati (blocco Ritiro con collo e costo già compilati) e si avvia la quotazione in background. **L'acquisto avviene subito dopo il salvataggio**, in un foglio sulla pagina pratica.

Motivi:
1. **La spedizione deve avere una pratica.** Se l'acquisto avvenisse prima e il salvataggio fallisse (seriale duplicato, validazione, rete), resterebbe una spedizione pagata e orfana.
2. **Il credito reale non deve dipendere da un form lungo.** L'intake ha bozza in localStorage e idempotenza in memoria (`intake.ts:66-88`). Mescolare un pagamento con quella logica rende ambigui i retry.
3. **Un errore Paccofacile non blocca la presa in carico.** La pratica è salva; la spedizione resta in bozza con "Completa la richiesta".
4. **Nessun tocco in più.** La quotazione prefetchata dall'intake rende il foglio istantaneo. Il bottone primario cambia nome e non si aggiunge.

Scartato "solo dalla pagina pratica, quando ci si ricorda": il ritiro va prenotato subito, altrimenti si perde un giorno di corriere.

### 3.2 Blocco Ritiro nell'intake (sezione 3 "Problema")

Compare quando Ingresso = Corriere e sostituisce il campo Tracking. Il tracking manuale resta disponibile se il cliente spedisce da solo.

```
┌─────────────────────────────────────┐
│ Ingresso                            │
│ [ ⌂ Banco ][▣ Corriere ]            │
│                                     │
│ ┌─ Ritiro dal cliente ──────── ◉ ─┐ │  Switch acceso
│ │ Pacco piccolo, 1 kg, 25×20×12 cm│ │  dal tipo dispositivo
│ │ Da Corso della Giovecca 47,     │ │
│ │ Ferrara                         │ │
│ │ Costo al cliente: Gratis        │ │  dalla regola default
│ │ Scegli il corriere dopo il      │ │
│ │ salvataggio.                    │ │
│ └─────────────────────────────────┘ │
│  Il cliente spedisce da solo?       │
│  Spegni e inserisci il tracking.    │
│                                     │
├─────────────────────────────────────┤ barra fissa
│ [Stampa] [Firma] [Salva e richiedi  │
│                   ritiro          ] │  bg-brand
└─────────────────────────────────────┘
```

- Lo switch è **acceso di default** se Paccofacile è configurato. Il blocco è un riepilogo in sola lettura: si modifica nel foglio. Unica eccezione: l'indirizzo mancante, che si inserisce qui.
- Switch spento: compare il campo Tracking di oggi e il bottone torna "Salva".
- Paccofacile non configurato: blocco assente, intake identico a oggi.
- Indirizzo mancante o incompleto: il blocco mostra l'`AddressField` e "Salva e richiedi ritiro" resta attivo. Al tocco, la validazione porta il focus sull'indirizzo con il messaggio di §8.
- Mobile: le etichette corte della barra sono "Stampa", "Firma" e "Salva e richiedi ritiro" su due righe. Il bottone primario resta `flex-[1.4]` e `h-12`, come oggi.
- "Salva e stampa" e "Salva e firma" con ritiro acceso aprono stampa o firma. Il foglio ritiro si apre al ritorno sulla pratica, e la bozza resta nel pannello.

### 3.3 Foglio "Richiedi ritiro"

`Sheet side="bottom"` su mobile (alto fino a 92 dvh, maniglia), `Dialog sm:max-w-lg` su desktop: stesso pattern di `new-intake-button.tsx`. Si apre da solo dopo "Salva e richiedi ritiro" (`/pratiche/[id]?spedizione=ritiro`).

**Stato principale (quotazione pronta)**

```
┌─────────────────────────────────────┐
│ ━━━                                 │
│ Richiedi ritiro            [Prova]  │  badge sandbox
│ Da Mario Rossi, Ferrara             │
│ a Dataflow, Ferrara                 │
│                                     │
│ Collo   Pacco piccolo, 1 kg   [▸]   │  riga riassuntiva
│ Assicurazione   No            [▸]   │
│ Al cliente   Gratis           [▸]   │
│                                     │
│ Scegli il corriere                  │
│ ┌─────────────────────────────────┐ │
│ │◉ mer 9 dic    GLS        6,79 € │ │  radio h-16
│ │  mattina      consegna   più    │ │
│ │               in 2 gg    econom.│ │
│ ├─────────────────────────────────┤ │
│ │○ mar 8 dic    SDA        7,42 € │ │
│ │  pomeriggio   consegna   ritiro │ │
│ │               in 1 g     prima  │ │
│ ├─────────────────────────────────┤ │
│ │○ mer 9 dic    BRT        8,10 € │ │
│ │  mattina      in 2 gg   ⎙ stampa│ │
│ ├─────────────────────────────────┤ │
│ │      Mostra altri 4 corrieri    │ │
│ └─────────────────────────────────┘ │
│                                     │
│ Credito Paccofacile 24,50 €         │
├─────────────────────────────────────┤
│ [   Paga 6,79 € e prenota        ]  │  bg-brand h-12
└─────────────────────────────────────┘
```

Regole della lista corrieri:
- Ordine per prezzo crescente, come arriva da `services_available`. Si mostrano i primi 3 e "Mostra altri N".
- È preselezionato il **corriere preferito** se presente e disponibile, altrimenti il più economico.
- Riga: data `first_day` abbreviata e giorno/mese (`mer 9 dic`); fascia `AM`→"mattina", `PM`→"pomeriggio"; nome corriere (`carrier`) con nome servizio (`name`) in muted se il corriere ha più servizi; "consegna in N gg" da `delivery_days`; prezzo `price_total.amount` IVA inclusa.
- Al massimo **un'etichetta** per riga, in questo ordine di priorità: "Preferito" › "Più economico" › "Ritiro prima" (data più vicina, se diversa da quella del più economico).
- **Stampante (`printer_required`).** In un *ritiro* chi stampa l'etichetta è il cliente. Se `printer_required = 1` la riga mostra `⎙ Il cliente stampa l'etichetta` in muted. Se nella lista c'è almeno un servizio con `printer_required = 0` compare un filtro sopra la lista: "Solo senza stampa" (`Toggle`). Per il ritorno il campo non si mostra: stampa il laboratorio.

**Righe riassuntive (si aprono in linea, una alla volta)**

```
Collo                                   ▾
 [Busta]  [Pacco piccolo]  [Pacco medio]  [Su misura]     ToggleGroup
 Peso [ 1 ] kg   L [25] A [20] P [12] cm                  solo per Su misura
 + Aggiungi un collo

Assicurazione                           ▾
 Assicura il contenuto              ○──      Switch, spento
 Valore assicurato  [ 300,00 ] €            appare se acceso
 Solo 6 corrieri su 10 assicurano questa spedizione.

Al cliente                              ▾
 [ Gratis ][ Al costo ][ Prezzo libero ]                  ToggleGroup
 Prezzo al cliente [ 10,00 ] €                            solo Prezzo libero
 Costo 6,79 €, al cliente 10,00 €, margine +3,21 €        muted, tabular
 ☑ Aggiungi al preventivo                                 Checkbox
```

- Ogni modifica a collo o assicurazione **riquota** con debounce di 600 ms. La lista mostra uno skeleton sulle righe e non svuota tutto. La selezione resta se il servizio è ancora presente. Se il servizio sparisce si passa al primo e lo annuncia una live region.
- Il margine si colora solo se negativo ("−2,00 €" in destructive). Con "Gratis" la riga dice "Costo 6,79 € a carico di Dataflow".
- I minimi API (1 kg, 2 cm) si applicano in input: chi scrive 0,3 kg vede "Minimo 1 kg: il corriere fattura comunque 1 kg."

**Data di ritiro.** Si prende `first_date` e `first_date_range` del servizio scelto. Il link "Cambia data" sotto la lista apre chip con i prossimi 5 giorni lavorativi × mattina/pomeriggio. Una data diversa dalla prima disponibile non si riquota: si invia a `save`, e se Paccofacile la rifiuta compare l'errore di §8. Vedi decisione aperta 4.

### 3.4 Flusso passo-passo e conteggio tocchi

Caso: nuova presa in carico, cliente esistente con indirizzo verificato, Paccofacile configurato, credito sufficiente.

| # | Azione dell'operatore | Tocco/clic | Cosa succede |
|---|---|---|---|
| — | Compila cliente, dispositivo, problema (come oggi) | — | invariato |
| 1 | Tocca **Corriere** in Ingresso | 1 | compare il blocco Ritiro già compilato; parte la quotazione in background |
| 2 | Tocca **Salva e richiedi ritiro** | 2 | la pratica si salva; si apre la pagina pratica con il foglio e il corriere preselezionato |
| 3 | Tocca **Paga 6,79 € e prenota** | 3 | `save` + `buy`; toast; il pannello mostra la rotta "Prenotata" |

**Totale: 3 tocchi**, rispetto a 2 per una presa in carico "corriere" di oggi (Corriere + Salva): **+1 tocco**.
- Scegliere un altro corriere: +1 (4 totali).
- Cliente senza indirizzo: digitazione + 1 tocco sul suggerimento.
- Assicurazione: +2 (switch e valore).

Desktop: stessi 3 clic. Tastiera: Tab fino al segmented, Spazio, Ctrl/⌘+Invio salva con l'azione primaria (scorciatoia suggerita, oggi assente), Invio sul bottone del dialog.

Dopo il tocco 3:
- toast `Ritiro prenotato: GLS, mercoledì 9 dicembre in mattinata.` con azione "Avvisa su WhatsApp";
- email al cliente (§10) con data, fascia, istruzioni d'imballo ed etichetta allegata se `printer_required = 1`;
- l'etichetta si scarica in background (§5.5).

---

## 4. Feature 2b: spedizione di ritorno (a "Pronto")

### 4.1 Aggancio

Oggi `status-menu.tsx:98` mostra il toast "Fissa il ritiro" a "Pronto". Nuova regola, **sempre con una sola azione nel toast**:

- pratica con `intakeMode = corriere` (oppure con una spedizione di ritiro): azione **"Prepara la spedizione"**, che apre il foglio di ritorno;
- altrimenti: "Fissa il ritiro", come oggi.

Nella card Spedizioni c'è comunque, per ogni pratica non terminale, il bottone "Nuova spedizione" (menu: Ritiro dal cliente / Spedizione al cliente). Quindi un ingresso al banco può tornare per corriere, e viceversa.

### 4.2 Foglio "Spedisci al cliente"

Stesso foglio di §3.3, con queste differenze:
- titolo "Spedisci al cliente"; mittente laboratorio, destinatario cliente;
- **collo precompilato dal ritiro**, se esiste ("Come all'andata: Pacco piccolo, 1 kg"), altrimenti dal preset del dispositivo;
- se il preventivo contiene già la spedizione (§6.2), la riga "Al cliente" mostra "Già nel preventivo: 8,00 €" e non si modifica;
- nessuna nota su `printer_required`, perché stampa il laboratorio;
- sotto la lista: `Prepara il pacco per mercoledì 9 dicembre, mattina. Lo trovi anche in Oggi.`

### 4.3 Calendario

L'acquisto di un ritorno crea un evento collegato alla pratica:
- tipo `consegna`, intera giornata;
- titolo `Corriere GLS in laboratorio, mattina`;
- assegnatari: gli assegnatari della pratica.

L'evento entra nella priorità di Oggi tramite `nextEventByJob` (`DUE_KINDS`). Il ritiro presso il cliente **non** crea eventi, perché non richiede lavoro al laboratorio. Compare però in Spedizioni › Oggi.

---

## 5. Feature 2c: gestione

### 5.1 Card "Spedizioni" nella pagina pratica

Posizione: colonna principale, **subito dopo Preventivo** (`page.tsx:143`). La rotta ha bisogno di larghezza: nell'aside da 20 rem sarebbe compressa. Su mobile la colonna è unica e la card segue Preventivo.

La card non compare se Paccofacile non è configurato e non ci sono spedizioni.

**Mobile: un ritiro in viaggio e nessun ritorno**

```
┌─────────────────────────────────────┐
│ Spedizioni              [+ Nuova ▾] │
│                                     │
│ Ritiro dal cliente     ● In viaggio │  pill indigo
│                                     │
│ Cliente ━━━━━━━━━━▶🚚─ ─ ─ ─ Lab    │  rotta: teal fin qui
│ Prenotata   In viaggio   Consegnata │  tappe xs muted
│                                     │
│ GLS, ritiro mer 9 dic mattina       │
│ Tracking  1Z99AA10123456784  [⧉]    │  mono + copia
│                                     │
│ [⎙ Etichetta] [↗ Traccia] [⋯]       │  h-11
│                                     │
│ Costo 6,79 €, al cliente gratis     │  muted, solo interno
└─────────────────────────────────────┘
```

Menu `⋯`:
- Segna come consegnata
- Invia di nuovo l'email al cliente
- Riquota e cambia corriere (solo prima del pagamento)
- Annulla spedizione
- Apri su Paccofacile

**Desktop: due spedizioni, la rotta a tutta larghezza**

```
┌ Spedizioni ─────────────────────────────────────────── [+ Nuova spedizione ▾] ┐
│ Ritiro dal cliente                                              ✓ Consegnata   │
│ Cliente ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━● Lab      │
│ GLS, ritirato mer 9 dic, arrivato ven 11 dic        Costo 6,79 €, cliente: gratis│
│ ────────────────────────────────────────────────────────────────────────────── │
│ Spedizione al cliente                                  ◌ Etichetta in preparaz. │
│ Lab ━━━━━━━━●─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ Cliente   │
│ BRT, ritiro in laboratorio lun 14 dic pomeriggio                                │
│ Etichetta in preparazione. Controllo di nuovo tra 30 s.   [Riprova ora]         │
│                                                       Costo 8,10 €, cliente 8,00│
└────────────────────────────────────────────────────────────────────────────────┘
```

Spedizione conclusa (consegnata o annullata): si comprime in una riga sola (`Collapsible`). Si espande con un tocco.

### 5.2 Rotta: specifica

- Due etichette di estremo (`Cliente`, `Lab` su mobile; `Laboratorio` da `sm`). L'ordine segue la direzione.
- Linea di 2 px. Tratto percorso `bg-brand`; tratto residuo tratteggiato in `--border`.
- Tre tappe: Prenotata (dopo `buy` riuscito), In viaggio, Consegnata. In "Bozza" e "Da pagare" la linea è tutta tratteggiata e senza camion.
- Icona `Truck` `size-4` sulla tappa attuale, con `aria-hidden`. Lo stato testuale è nella pill e nel testo alternativo della rotta (`role="img"`, `aria-label="Ritiro dal cliente: in viaggio, seconda tappa di tre"`).
- Errore: tratto e camion diventano `destructive` alla tappa in cui si è fermato.
- Animazione: il camion scorre di una tappa in 400 ms ease-out solo quando lo stato cambia mentre la pagina è aperta. Niente con `prefers-reduced-motion`.
- Versione mini (elenco): 56 px di larghezza, solo linea e pallino, nessuna etichetta.

### 5.3 Stati della spedizione

| Stato tecnico | Etichetta operatore | Pill | Quando | Azione primaria |
|---|---|---|---|---|
| `bozza` | Bozza | slate | foglio chiuso senza confermare, oppure `save` fallito | Completa la richiesta |
| `creata` | Da pagare | amber | `save` ok, `buy` non fatto (credito insufficiente) | Paga 6,79 € |
| `pagata` | Etichetta in preparazione | sky + spinner | `buy` ok, etichetta non ancora disponibile | Riprova ora |
| `etichetta_pronta` | Pronta per il ritiro | teal | PDF disponibile | Stampa etichetta (ritorno) / Invia etichetta al cliente (ritiro) |
| `in_transito` | In viaggio | indigo | data ritiro passata e `tracking_numbers` presente | Traccia |
| `consegnata` | Consegnata | emerald | segnata a mano o automatica (§5.4) | — |
| `errore` | Da controllare | rose | errore non recuperabile in `save`/`buy`/etichetta | Vedi dettagli |
| `annullata` | Annullata | muted barrata | annullata dall'operatore | — |

Indigo e non blu per "In viaggio": il blu è il workspace RD.

### 5.4 Transizioni automatiche e manuali

- `in_transito` si calcola quando si visualizza la pagina o l'elenco. Non serve uno scheduler, che oggi non esiste (mappa del codice §6).
- `consegnata`:
  - **ritiro**: un tocco su "Pacco arrivato" nella card. In più, si propone in automatico quando la pratica passa a "In diagnosi" o a uno stato successivo: chip nella card "Segnare il ritiro come consegnato?" [Sì].
  - **ritorno**: diventa consegnata da sola quando la pratica passa a "Riconsegnato".
- **Annulla:** l'API non documenta un annullamento.
  - Prima del pagamento: si annulla localmente.
  - Dopo il pagamento: il dialog avvisa che l'annullamento va chiesto a Paccofacile e propone il link "Apri su Paccofacile". La spedizione si segna come annullata qui.

### 5.5 Etichetta non ancora pronta (attesa gestita)

- Dopo `buy`, il server prova subito `GET label`. Se non è pronta, stato `pagata`.
- Con la card o il foglio aperti, il client riprova ogni 30 s per 10 minuti (backoff 30, 30, 60, 60, 120 s…). La riga dice "Etichetta in preparazione. Controllo di nuovo tra 30 s." e il conto alla rovescia è solo visivo, senza `aria-live` a ogni secondo.
- "Riprova ora" forza un tentativo.
- Oltre 10 minuti: "Paccofacile non ha ancora preparato l'etichetta. Di solito serve qualche minuto. Riprova più tardi o aprila da Paccofacile." Lo stato resta `pagata`, **non errore**.
- Ogni apertura della pagina o dell'elenco ritenta una volta, lato server.
- Etichetta pronta mentre si guarda: la pill cambia, la live region annuncia "Etichetta pronta", il bottone diventa primario. Per un ritiro con `printer_required = 1` l'etichetta parte da sola via email al cliente (§10).
- **Stampa:** apre il PDF in una nuova scheda (`/api/spedizioni/[id]/etichetta`), che dalla PWA va nel viewer di sistema. Su A4, come le altre stampe (spec: "stampante normale").

### 5.6 Elenco globale "Spedizioni" (`/spedizioni`)

Navigazione: voce nel sidebar, gruppo principale, dopo Calendario, icona `Truck`. Su mobile va nel menu utente (`SECONDARY_NAV`) per non portare la bottom bar a 5 voci. Il lavoro quotidiano arriva comunque in **Oggi**:
- "Etichette da stampare";
- "Corriere in laboratorio oggi";
- "Spedizioni da controllare".

Queste righe compaiono come voci della lista Da fare con il perché in alto, secondo il modello esistente.

**Mobile**

```
┌─────────────────────────────────────┐
│ Spedizioni                          │
│ ┌─────────────────────────────────┐ │
│ │ Credito Paccofacile    24,50 €  │ │  riquadro bg-muted/30
│ │ Basta per circa 3 spedizioni.   │ │
│ │                  [Ricarica ↗]   │ │
│ └─────────────────────────────────┘ │
│ [Da fare 3][In viaggio 5][Problemi 1][Tutte] │  Tabs, scroll orizzontale
│                                     │
│ Oggi                                │  gruppo
│ ┌─────────────────────────────────┐ │
│ │ RE-2026-0042  Spedizione  ⎙     │ │  codice colore ws
│ │ Lab ━●─ ─ ─ Cliente             │ │  rotta mini
│ │ BRT in laboratorio, pomeriggio  │ │
│ │ Pronta per il ritiro            │ │
│ └─────────────────────────────────┘ │
│ ┌─────────────────────────────────┐ │
│ │ RD-2026-0117  Ritiro            │ │
│ │ Cliente ─ ─ ─ Lab               │ │
│ │ Da pagare: 6,79 €    [Paga]     │ │
│ └─────────────────────────────────┘ │
│ Domani                              │
│ …                                   │
└─────────────────────────────────────┘
```

**Desktop (tabella, pattern `jobs-table`)**

```
┌ Spedizioni ───────────────────────────────── Credito Paccofacile 24,50 € [Ricarica ↗] ┐
│ [Da fare 3] [In viaggio 5] [Problemi 1] [Tutte]                     [Cerca codice…]   │
│ Pratica       Tipo         Rotta      Corriere  Ritiro         Stato           Costo  │
│ RE-2026-0042  Spedizione   ━●─ ─ ─    BRT       oggi, pom.     Pronta p. rit.  8,10 € │
│ RD-2026-0117  Ritiro       ─ ─ ─ ─    GLS       mer 9, matt.   Da pagare       6,79 € │
│ RD-2026-0109  Ritiro       ━━━━●─ ─   SDA       mar 8, pom.    In viaggio      7,42 € │
└───────────────────────────────────────────────────────────────────────────────────────┘
```

Contenuto delle tab:
- **Da fare:** bozze, da pagare, etichette pronte da stampare o inviare, corriere in laboratorio oggi o domani. Ordinate per data di ritiro.
- **In viaggio:** `in_transito`. Ordinate per data prevista di consegna; se superata, il testo "Consegna prevista ieri" è in amber.
- **Problemi:** `errore`, `pagata` da più di 30 minuti senza etichetta, "In viaggio" oltre la consegna prevista di 2 giorni lavorativi.
- **Tutte:** paginata, ultime per prime.

Riga intera cliccabile verso la pratica, con ancora `#spedizioni`. L'azione in riga (Paga, Stampa) è un bottone separato con `stopPropagation`.

### 5.7 Credito

- Si legge con `GET customers/credit` all'apertura dell'elenco, del foglio e delle impostazioni. Cache di 60 s lato server.
- Indicatore:
  - credito ≥ costo medio × 3: testo neutro;
  - credito sotto la soglia: amber con "Credito basso";
  - 0,00 €: destructive con "Credito esaurito".
- Il link "Ricarica ↗" apre l'area ricarica di Paccofacile (link esterno, nuova scheda).
- "Basta per circa N spedizioni" usa la media degli ultimi 10 costi reali e compare solo con almeno 3 spedizioni.
- **Prima dell'acquisto**, nel foglio: se il credito è inferiore al prezzo selezionato, il footer cambia (§8.2). Il controllo è anche lato server, prima di `buy`.

---

## 6. Feature 2d: costi e preventivo

### 6.1 Per ogni spedizione

`ToggleGroup` a tre voci (come `Segmented`):

| Voce | Prezzo al cliente | Riga di riepilogo (solo operatore) |
|---|---|---|
| Gratis | 0 | Costo 6,79 € a carico di Dataflow |
| Al costo | = `price_total.amount` scelto | Costo 6,79 €, al cliente 6,79 € |
| Prezzo libero | input € (`parseEuro`) | Costo 6,79 €, al cliente 10,00 €, margine +3,21 € |

- Default dalle impostazioni, separato per ritiro e ritorno (es. ritiro Gratis, ritorno Al costo).
- Con "Al costo", cambiando corriere o assicurazione si aggiorna anche il prezzo al cliente. Il valore si fissa quando si conferma l'acquisto.
- Si salvano `costCents` (reale, da Paccofacile, IVA inclusa), `customerPriceCents` e `pricingMode`.

### 6.2 Nel preventivo, senza stravolgerlo

Oggi il preventivo è un importo unico con una descrizione. Proposta minima:
- `quoteAmountCents` resta il **totale** che il cliente approva;
- si aggiunge un solo campo nullable, `quoteShippingCents`: la parte del totale dovuta a spedizioni;
- nel `QuoteDialog` compare, sopra l'importo, una riga per ogni spedizione con prezzo al cliente > 0 e "Aggiungi al preventivo" attivo:

```
┌─────────────── Invia preventivo ───────────────┐
│ Intervento        [ 180,00 ] €                 │
│ ☑ Ritiro dal cliente (GLS)          10,00 €    │  Checkbox
│ ☑ Spedizione al cliente (stima)      8,00 €    │  vedi sotto
│ ─────────────────────────────────────────────  │
│ Totale                              198,00 €   │  text-2xl tabular
│ Descrizione                                    │
│ [Recupero completo, consegna su disco esterno] │
│                       [Annulla] [Invia]        │
└────────────────────────────────────────────────┘
```

- **Ritorno non ancora creato:** il preventivo arriva prima di "Pronto". La riga "Spedizione al cliente (stima)" appare se la pratica è entrata per corriere. Il prezzo è precompilato dalla regola di default: con "Al costo" si usa la **quotazione del corriere più economico** (o del preferito) con il collo dell'andata, ricalcolata all'apertura del dialog; resta modificabile. Quando a "Pronto" si crea il ritorno, la riga "Al cliente" del foglio mostra "Già nel preventivo: 8,00 €" e il costo reale diventa il margine.
- **Card preventivo:** sotto l'importo grande, una riga muted "di cui spedizioni 18,00 €".
- **Pagina pubblica:** sotto l'importo, "di cui spedizione 18,00 €". Il cliente vede solo quello che paga, mai costo né margine.
- **Email preventivo:** nuovo placeholder `{{spedizione}}`, vuoto se zero. Il template di default diventa "Importo: {{importo}}{{spedizione}}", dove `{{spedizione}}` vale ", di cui spedizione 18,00 €".
- **Ritiro pagato dal cliente prima del preventivo:** resta registrato sulla spedizione e si somma qui. Nessun incasso separato: fatturazione è un non-obiettivo.

---

## 7. Feature 2e: assicurazione (contrassegno escluso)

- `Switch` "Assicura il contenuto", spento di default, nella riga Assicurazione del foglio.
- Acceso: input "Valore assicurato" in € (obbligatorio, > 0). Il focus va lì e la riquotazione parte dopo 600 ms dall'ultima cifra.
- Riepilogo della riga chiusa: "Sì, 300,00 €" oppure "No".
- Nella lista corrieri il prezzo include già l'assicurazione (`price_total`). Sotto il prezzo, in xs muted: "di cui assicurazione 2,10 €", da `accessories[].price` con `accessory_id` 7.
- Riquotazione con meno corrieri: una riga di contesto sopra la lista, "Solo 6 corrieri su 10 assicurano questa spedizione." Il conteggio "su 10" viene dall'ultima quotazione senza accessori, tenuta in memoria.
- Nessun corriere disponibile con assicurazione: vedi §8.3.
- Helper sotto il valore: "Indica il valore del dispositivo. Il rimborso segue le condizioni del corriere e non copre il valore dei dati." La frase sui dati vale solo nel workspace RD.
- Il contrassegno non compare da nessuna parte nella UI.

---

## 8. Stati di errore (wireframe e testo)

Regola comune: l'errore dice cosa è successo e cosa fare, senza scuse. Gli errori del foglio stanno **dentro il foglio**, sopra il footer, con `Alert`. Si usa `variant="destructive"` solo se blocca. I toast servono solo per gli esiti.

### 8.1 API Paccofacile non raggiungibile

```
│ ┌ ⚠ Paccofacile non risponde ──────┐│
│ │ Non riesco a calcolare i prezzi. ││
│ │ La pratica è salvata: puoi       ││
│ │ richiedere il ritiro più tardi.  ││
│ │ [Riprova]   [Chiudi, lo faccio   ││
│ │             dopo]                ││
│ └──────────────────────────────────┘│
```

"Chiudi, lo faccio dopo" lascia una **bozza** nella card e in Spedizioni › Da fare. Timeout lato server: 15 s. Il retry automatico avviene una sola volta, poi si chiede all'operatore.

Un HTTP 500 con `messages: []` di solito indica credenziali sbagliate per l'ambiente. All'operatore si mostra lo stesso messaggio. All'**admin** si aggiunge: "Controlla le credenziali e l'ambiente (Prova o Reale) in Impostazioni › Spedizioni."

### 8.2 Credito insufficiente

```
├─────────────────────────────────────┤
│ ⚠ Credito insufficiente: hai 0,00 €,│  Alert destructive
│   servono 6,79 €.                   │
│ [Ricarica su Paccofacile ↗]         │
│ [Salva e paga dopo]  [Aggiorna      │
│                       credito]      │
└─────────────────────────────────────┘
```

- Il bottone primario "Paga e prenota" **non c'è**: lo sostituisce "Salva e paga dopo", che esegue `save` senza `buy` (stato "Da pagare").
- "Aggiorna credito" rilegge il credito. Se ora basta, il footer torna allo stato normale.
- Testo sotto: "La data di ritiro non è garantita finché non paghi." Se al pagamento la data è passata, "Paga" riquota e chiede conferma del nuovo prezzo (§8.6).
- Con il credito attuale di 0 € questo è il **primo stato** che vedrà chi prova in live. Per questo il messaggio dice quanto serve.

### 8.3 Nessun corriere disponibile

```
│ ┌──────────────────────────────────┐│
│ │ Nessun corriere per questa       ││  Empty
│ │ spedizione.                      ││
│ │ Con l'assicurazione i corrieri   ││  riga mostrata solo
│ │ disponibili sono meno.           ││  se causa probabile
│ │ [Togli l'assicurazione]          ││
│ │ [Modifica il collo]              ││
│ └──────────────────────────────────┘│
```

Cause in ordine di probabilità, ognuna con la sua azione:
1. accessori → "Togli l'assicurazione";
2. collo fuori limiti → "Modifica il collo";
3. località non servita → "Controlla CAP e città".

### 8.4 Indirizzo incompleto

- In intake o nel foglio, prima di quotare: il campo mancante ha il messaggio inline. Esempio: "Manca il civico. Se non c'è, scrivi SNC."
- Telefono mancante (obbligatorio per Paccofacile, `header_name`/`address`/`phone`): "Il corriere ha bisogno di un telefono del cliente." con l'input in linea.
- Errore 400/5000 da `save` con campi mancanti: si mappano i path (`pickup.phone`, `destination.address`…) sui campi del foglio, con messaggi italiani. Se un path non è mappato, compare un Alert generico che elenca i campi: "Paccofacile chiede: telefono del mittente."

### 8.5 Etichetta non ancora pronta

Vedi §5.5. Non è mai un errore prima di 30 minuti.

### 8.6 Altri

| Caso | Testo | Azione |
|---|---|---|
| Prezzo cambiato tra quotazione e acquisto | "Il prezzo è cambiato: ora 7,20 € (prima 6,79 €)." | [Paga 7,20 € e prenota] |
| Data di ritiro non più valida | "La data di ritiro scelta non è più disponibile. Primo ritiro: giovedì 10 dicembre, mattina." | [Usa questa data] |
| `buy` fallito dopo `save` riuscito | "Spedizione creata ma non pagata. Il credito non è stato scalato." | stato Da pagare, [Paga 6,79 €] |
| Esito di `buy` incerto (timeout) | "Non so se il pagamento è andato a buon fine. Controllo prima di riprovare." | il server rilegge il dettaglio prima di ripetere `buy`; nessun secondo addebito |
| Credenziali assenti | "Le spedizioni non sono configurate. Chiedi a un amministratore." | (admin: [Configura]) |
| Offline (PWA) | "Sei offline. Le spedizioni richiedono la connessione." | bottoni disattivati, bozza salvata |

---

## 9. Feature 2f: Impostazioni › Spedizioni

Nuova voce in `SECTIONS` (`settings-nav.tsx`): "Spedizioni", icona `Truck`, route `/impostazioni/spedizioni`. Card `SettingsCard` impilate e `SaveBar` sticky, come `CompanyForm`.

```
┌─────────────────────────────────────┐
│ Collegamento Paccofacile            │
│ Ambiente  [ Prova ][ Reale ]        │  Segmented
│ ⚠ In Reale ogni acquisto scala      │  solo se Reale
│   credito vero.                     │
│ Account number  [ 102938          ] │
│ Token           ••••••••3f9a  [Sostituisci]
│ API key         ••••••••77c2  [Sostituisci]
│ [Verifica collegamento]             │
│ ✓ Collegato come Dataflow di Carta  │
│   F. Credito 0,00 €.                │
├─────────────────────────────────────┤
│ Laboratorio (mittente e destinatario)│
│ Nome sul pacco  [ Dataflow        ] │
│ Referente       [ Francesco Carta ] │
│ Telefono        [ 0532 …          ] │
│ Email           [ lab@data-flow…  ] │
│ Indirizzo       ┌──────────────────┐│
│                 │ Corso della      ││  AddressField
│                 │ Giovecca 47/4    ││
│                 │ 44121 Ferrara FE ││
│                 │ ✓ Verificato     ││
│                 └──────────────────┘│
│ [Usa i dati di Azienda]             │  copia da company
├─────────────────────────────────────┤
│ Colli per tipo di dispositivo       │
│ HDD          Pacco piccolo  1 kg  ▸ │
│ SSD          Busta piccola        ▸ │
│ NAS          Pacco 1 kg per disco ▸ │
│ …                                   │
├─────────────────────────────────────┤
│ Corriere e costi                    │
│ Corriere preferito [Nessuno      ▾] │
│ Ritiro: al cliente [Gratis       ▾] │
│ Ritorno: al cliente [Al costo    ▾] │
│ Documento d'acquisto [Fattura    ▾] │  ricevuta / fattura
│                      [Mensile    ▾] │  mensile / singola
└─────────────────────────────────────┘
```

- **Credenziali:** salvate cifrate (`encryptSecret`, AAD = chiave impostazione). Si mostrano solo le ultime 4 cifre. "Sostituisci" apre un input vuoto di tipo password con il pulsante "Mostra". Il valore vecchio non torna mai al browser.
- **Verifica collegamento:** chiama `customers/account` e `customers/credit`, poi mostra nome account e credito. Un 500 con `messages: []` dà "Le credenziali non funzionano in Prova. Sono chiavi di Reale?"
- **Ambiente:** il passaggio a Reale chiede conferma con `AlertDialog`: "Passare all'ambiente Reale? Da ora ogni spedizione pagata scala credito vero dal conto Paccofacile." [Passa a Reale]. In Prova un badge "Prova" compare nel foglio e nell'elenco.
- **Colli per tipo:** tabella delle due liste di dispositivi (`DEVICE_TYPES` RD e RE). Ogni riga apre un piccolo editor: preset Busta piccola, Busta media, Pacco piccolo, Pacco medio, Su misura, con peso e dimensioni L×A×P. Per i tipi `multiDisk` (NAS, RAID, Server) il peso scala con il numero di dischi: "Peso base + N kg per disco". Valori iniziali da confermare (decisione aperta 2):

| Tipo | Preset iniziale |
|---|---|
| HDD, PCB HDD/SSD | Pacco piccolo, 1 kg, 25×20×12 |
| SSD, USB/SD | Busta piccola (Paccofacile `PICCOLA`, max 1 kg) |
| Smartphone, Smartphone/tablet | Pacco piccolo, 1 kg, 25×20×12 |
| NAS, RAID | Pacco medio, 3 kg + 0,7 kg per disco, 40×30×30 |
| Server | Su misura, 15 kg, 70×50×30 |
| Scheda PC/notebook | Pacco medio, 3 kg, 50×40×15 |
| Console | Pacco medio, 5 kg, 50×40×20 |
| Elettronica varia, Altro | Pacco piccolo, 1 kg, 30×20×15 |

- **Corriere preferito:** `Select` con i servizi nazionali (`dove = 1`) letti da `service/carriers`. Effetto: preselezione ed etichetta "Preferito". **Non** cambia l'ordine della lista.
- **Documento d'acquisto:** `billing_type` e `billing_date` di `buy`. Nessun default silenzioso sui soldi: il campo è obbligatorio prima del primo acquisto in Reale.
- **Avviso Google Places:** in Impostazioni › Azienda, una riga muted se la chiave Google manca: "Autocompletamento indirizzi spento: manca la chiave Google." Il resto dell'app funziona in manuale.

---

## 10. Feature 2g: pagina pubblica `/s/[token]` ed email

### 10.1 Pagina pubblica

Nuovo blocco "Spedizione", sotto lo stato e prima del preventivo. Compare solo se c'è una spedizione da `pagata` in poi e non annullata. Whitelist esplicita in `PublicJob`: direzione, corriere (nome), data e fascia di ritiro, data prevista di consegna, tracking e link di tracciamento, stato pubblico.

```
┌─────────────────────────────────────┐
│ Spedizione                          │
│ Tu ━━━━━━━━━▶🚚─ ─ ─ ─ Dataflow      │  stessa rotta
│ Ritiro: mercoledì 9 dicembre,       │
│ in mattinata, con GLS.              │
│ Prepara il pacco ben imbottito e    │
│ attacca l'etichetta che ti abbiamo  │
│ inviato via email.                  │
│ Tracking 1Z99AA10123456784          │
│ [Segui la spedizione ↗]             │
└─────────────────────────────────────┘
```

- Etichette degli estremi: "Tu" e "Dataflow" (nome azienda dalle impostazioni).
- Mai: costo, margine, credito, preferenze, indirizzo del cliente. L'indirizzo del laboratorio è già pubblico tra i dati aziendali.
- L'etichetta PDF **non** si scarica dalla pagina pubblica: contiene nome, indirizzo e telefono del cliente, e il link può essere inoltrato. Si invia via email (decisione aperta 3).
- `STATUS_HINT.pronto` con un ritorno prenotato diventa: "Il dispositivo è pronto e partirà con {corriere} {data}." Senza spedizione resta il testo attuale.

### 10.2 Email

Due nuovi template in Impostazioni › Messaggi, con i placeholder `{{corriere}}`, `{{data_ritiro}}`, `{{fascia}}`, `{{tracking}}`, `{{link_tracking}}`, `{{link}}`.

**Ritiro prenotato** (all'acquisto del ritiro):
> Oggetto: Ritiro del tuo dispositivo, pratica {{codice}}
>
> Ciao {{nome}},
> il corriere {{corriere}} passerà a ritirare il pacco {{data_ritiro}}, {{fascia}}, all'indirizzo che ci hai indicato.
> Imballa il dispositivo con cura: per i dischi usa una scatola rigida e almeno 5 cm di imbottitura su ogni lato.
> {{#etichetta}}In allegato trovi l'etichetta: stampala e attaccala sul pacco.{{/etichetta}}
> Puoi seguire la pratica qui: {{link}}

**Spedizione al cliente** (alla prima etichetta pronta del ritorno, o all'acquisto se si preferisce):
> Oggetto: Il tuo dispositivo è in partenza, pratica {{codice}}
>
> Ciao {{nome}},
> il dispositivo parte {{data_ritiro}} con {{corriere}}. Consegna prevista: {{data_consegna}}.
> Tracking: {{tracking}}, {{link_tracking}}

Il `Switch` "Invia email al cliente" è nel footer del foglio, acceso di default, con la stessa regola del cambio stato (disattivato se il cliente non ha email). WhatsApp: azione nel toast di conferma, con lo stesso testo accorciato.

---

## 11. Componenti

### 11.1 Nuovi componenti applicativi

| Componente | Posizione | Note |
|---|---|---|
| `AddressField` | `src/components/address/address-field.tsx` | combobox cmdk in `Popover` + campi strutturati in `Collapsible`; props `value`, `onChange`, `required`, `mode` |
| `AddressSummary` | idem | riepilogo a 2 righe + badge fonte; usato in scheda cliente e foglio |
| `GoogleAttribution` | idem | logo self-hosted, `translate="no"` |
| `PickupBlock` | `src/components/intake/pickup-block.tsx` | riepilogo ritiro nell'intake |
| `ShipmentSheet` | `src/components/shipping/shipment-sheet.tsx` | foglio ritiro e ritorno (Sheet mobile / Dialog desktop) |
| `CarrierList` | `src/components/shipping/carrier-list.tsx` | `RadioGroup` di `CarrierOption`, "Mostra altri", filtro senza stampa |
| `ParcelEditor` | `src/components/shipping/parcel-editor.tsx` | preset + su misura + multi-collo |
| `PricingPicker` | `src/components/shipping/pricing-picker.tsx` | Gratis / Al costo / Prezzo libero + riga margine |
| `InsuranceField` | `src/components/shipping/insurance-field.tsx` | switch + valore |
| `ShipmentRoute` | `src/components/shipping/shipment-route.tsx` | la rotta, varianti `full` e `mini` |
| `ShipmentStatusBadge` | `src/components/shipping/status-badge.tsx` | tinte di §5.3 |
| `ShipmentsCard` | `src/components/job/shipments-card.tsx` | card nella pagina pratica |
| `LabelStatus` | `src/components/shipping/label-status.tsx` | attesa etichetta con polling e backoff |
| `CreditIndicator` | `src/components/shipping/credit-indicator.tsx` | credito con soglie |
| `ShipmentsTable` / `ShipmentsList` | `src/components/shipping/` | elenco globale desktop / mobile |
| `ShippingSettingsForm`, `ParcelPresetsEditor`, `SecretField` | `src/components/settings/` | impostazioni; `SecretField` generalizza `temp-password-field` |
| `PublicShipment` | `src/components/public/shipment-panel.tsx` | blocco pagina pubblica |

### 11.2 Componenti shadcn da aggiungere (`npx shadcn@latest add …`)

| Componente | Perché |
|---|---|
| `radio-group` | lista corrieri: semantica radio, frecce da tastiera |
| `tabs` | elenco Spedizioni (Da fare / In viaggio / Problemi / Tutte) |
| `empty` | "nessun corriere", elenco vuoto (componente radix-nova; se assente nel registry, `Card` + testo) |
| `spinner` | facoltativo: oggi si usa `Loader2 animate-spin`, va bene continuare |

Già presenti e riusati: `command`, `popover`, `collapsible`, `sheet`, `dialog`, `alert`, `alert-dialog`, `toggle-group`, `switch`, `checkbox`, `select`, `field`, `input-group`, `skeleton`, `table`, `badge`, `tooltip`, `sonner`.

Non servono `progress` (l'attesa etichetta non ha una percentuale reale), `calendar` (le date di ritiro sono 5 chip) e `hover-card`.

---

## 12. Microcopy completa

Regole: verbi attivi, frasi brevi, maiuscola solo a inizio frase, una sola azione per nome lungo tutto il flusso. "Richiedi ritiro" produce "Ritiro prenotato". "Paga e prenota" produce "Ritiro prenotato" o "Spedizione prenotata". Gli errori non si scusano. Date nel formato `mercoledì 9 dicembre` nel testo e `mer 9 dic` nelle liste. Importi con `formatEuro`.

### 12.1 Indirizzo

| Elemento | Testo |
|---|---|
| Label | Indirizzo |
| Label in intake | Indirizzo (per le spedizioni) |
| Placeholder | Via, civico e città |
| Suggerimenti: in caricamento | Cerco… |
| Nessun risultato | Nessun indirizzo trovato. Controlla la via o inseriscilo a mano. |
| Voce manuale | Inserisci a mano |
| Badge | Verificato · Inserito a mano |
| Link | Modifica |
| Campi | Via · Civico · CAP · Città · Provincia · Nazione · Citofono o note per il corriere |
| Placeholder provincia | FE |
| Placeholder citofono | Es. scala B, citofono Rossi |
| Civico mancante | Google non ha il civico: aggiungilo. Senza civico scrivi SNC. |
| CAP non valido | Il CAP ha 5 cifre. |
| Provincia non valida | Scrivi la sigla della provincia, es. FE. |
| CAP e città incoerenti (avviso) | CAP e città non corrispondono. Controlla prima di spedire. |
| Offline / errore | Suggerimenti non disponibili. Inserisci l'indirizzo a mano. |
| Obbligatorio per spedire | Serve l'indirizzo completo per richiedere il ritiro. |
| Annuncio screen reader | 4 indirizzi trovati. · Indirizzo scelto: Corso della Giovecca 47, Ferrara. |

### 12.2 Intake

| Elemento | Testo |
|---|---|
| Switch | Ritiro dal cliente |
| Riepilogo collo | Pacco piccolo, 1 kg, 25×20×12 cm |
| Riepilogo origine | Da Corso della Giovecca 47, Ferrara |
| Riepilogo costo | Costo al cliente: Gratis |
| Nota | Scegli il corriere dopo il salvataggio. |
| Aiuto sotto lo switch | Il cliente spedisce da solo? Spegni e inserisci il tracking. |
| Bottone primario | Salva e richiedi ritiro |
| Toast salvataggio (con ritiro) | Pratica RD-2026-0117 salvata. Scegli il corriere. |

### 12.3 Foglio ritiro e ritorno

| Elemento | Testo |
|---|---|
| Titolo ritiro / ritorno | Richiedi ritiro · Spedisci al cliente |
| Sottotitolo | Da Mario Rossi, Ferrara, a Dataflow, Ferrara |
| Badge sandbox | Prova |
| Righe | Collo · Assicurazione · Al cliente |
| Preset collo | Busta piccola · Busta media · Pacco piccolo · Pacco medio · Su misura |
| Campi su misura | Peso (kg) · Lunghezza (cm) · Altezza (cm) · Profondità (cm) |
| Link multi-collo | Aggiungi un collo · Rimuovi |
| Minimi | Minimo 1 kg: il corriere fattura comunque 1 kg. · Minimo 2 cm per lato. |
| Sezione lista | Scegli il corriere |
| Caricamento | Calcolo i prezzi… |
| Fascia | mattina · pomeriggio |
| Consegna | consegna in 1 giorno · consegna in 2 giorni |
| Etichette | Preferito · Più economico · Ritiro prima |
| Stampante | Il cliente stampa l'etichetta |
| Filtro | Solo senza stampa |
| Espandi | Mostra altri 4 corrieri · Mostra meno |
| Cambia data | Cambia data |
| Assicurazione | Assicura il contenuto · Valore assicurato |
| Helper assicurazione (RD) | Indica il valore del dispositivo. Il rimborso segue le condizioni del corriere e non copre il valore dei dati. |
| Meno corrieri | Solo 6 corrieri su 10 assicurano questa spedizione. |
| Di cui | di cui assicurazione 2,10 € |
| Costi | Gratis · Al costo · Prezzo libero · Prezzo al cliente |
| Riepilogo costi | Costo 6,79 € a carico di Dataflow. · Costo 6,79 €, al cliente 10,00 €, margine +3,21 €. |
| Checkbox | Aggiungi al preventivo |
| Già nel preventivo | Già nel preventivo: 8,00 € |
| Email | Invia email al cliente |
| Credito (footer) | Credito Paccofacile 24,50 € |
| Primario | Paga 6,79 € e prenota |
| Secondario | Chiudi, lo faccio dopo |
| Ritorno, nota | Prepara il pacco per mercoledì 9 dicembre, mattina. Lo trovi anche in Oggi. |
| Toast ritiro | Ritiro prenotato: GLS, mercoledì 9 dicembre in mattinata. [Avvisa su WhatsApp] |
| Toast ritorno | Spedizione prenotata: BRT passa in laboratorio lunedì 14 dicembre, pomeriggio. [Stampa etichetta] |
| Toast bozza | Bozza salvata nella pratica. |

### 12.4 Card e elenco

| Elemento | Testo |
|---|---|
| Titolo card | Spedizioni |
| Nuova | Nuova spedizione · Ritiro dal cliente · Spedizione al cliente |
| Vuoto (corriere) | Nessuna spedizione. Richiedi il ritiro: il corriere passa dal cliente. [Richiedi ritiro] |
| Vuoto (banco) | Nessuna spedizione. |
| Tipo | Ritiro dal cliente · Spedizione al cliente |
| Stati | Bozza · Da pagare · Etichetta in preparazione · Pronta per il ritiro · In viaggio · Consegnata · Da controllare · Annullata |
| Tappe rotta | Prenotata · In viaggio · Consegnata |
| Estremi rotta | Cliente · Laboratorio (Lab su mobile) |
| Azioni | Completa la richiesta · Paga 6,79 € · Stampa etichetta · Invia etichetta al cliente · Traccia · Copia tracking · Pacco arrivato · Segna come consegnata · Riquota e cambia corriere · Annulla spedizione · Apri su Paccofacile · Invia di nuovo l'email |
| Etichetta in attesa | Etichetta in preparazione. Controllo di nuovo tra 30 s. [Riprova ora] |
| Etichetta lenta | Paccofacile non ha ancora preparato l'etichetta. Di solito serve qualche minuto. Riprova più tardi o aprila da Paccofacile. |
| Etichetta pronta (live) | Etichetta pronta. |
| Proposta consegna | Segnare il ritiro come consegnato? [Sì] |
| Tracking copiato | Tracking copiato. |
| Annulla prima del pagamento (dialog) | Annullare la spedizione? Non è stata pagata: nessun costo. [Annulla spedizione] [Indietro] |
| Annulla dopo il pagamento (dialog) | Annullare la spedizione? È già pagata: per il rimborso chiedi l'annullamento anche su Paccofacile. [Apri su Paccofacile ↗] [Segna come annullata] [Indietro] |
| Toast annullata | Spedizione annullata. |
| Costo interno | Costo 6,79 €, al cliente gratis |
| Pagina elenco | Spedizioni |
| Tab | Da fare · In viaggio · Problemi · Tutte |
| Gruppi | Oggi · Domani · Questa settimana · Più avanti |
| Ritardo | Consegna prevista ieri · Consegna prevista 3 giorni fa |
| Vuoto Da fare | Niente da preparare. Le nuove spedizioni compaiono qui. |
| Vuoto In viaggio | Nessun pacco in viaggio. |
| Vuoto Problemi | Nessun problema. |
| Vuoto Tutte | Nessuna spedizione. Si richiedono dalla pratica, scegliendo Ingresso: Corriere. |
| Credito | Credito Paccofacile 24,50 € · Credito basso · Credito esaurito · Basta per circa 3 spedizioni. · Ricarica |
| Oggi (righe Da fare) | Etichetta da stampare · Corriere in laboratorio oggi · Spedizione da controllare |

### 12.5 Errori

| Caso | Titolo | Testo | Azioni |
|---|---|---|---|
| API giù | Paccofacile non risponde | Non riesco a calcolare i prezzi. La pratica è salvata: puoi richiedere il ritiro più tardi. | Riprova · Chiudi, lo faccio dopo |
| API giù (admin, in più) | — | Controlla le credenziali e l'ambiente (Prova o Reale) in Impostazioni › Spedizioni. | Apri impostazioni |
| Credito | Credito insufficiente | Hai 0,00 €, servono 6,79 €. La data di ritiro non è garantita finché non paghi. | Ricarica su Paccofacile · Salva e paga dopo · Aggiorna credito |
| Nessun corriere | Nessun corriere per questa spedizione | Con l'assicurazione i corrieri disponibili sono meno. | Togli l'assicurazione · Modifica il collo |
| Località non servita | Nessun corriere per questa località | Controlla CAP e città del cliente. | Modifica indirizzo |
| Indirizzo | — | Serve l'indirizzo completo per richiedere il ritiro. · Manca il civico. Se non c'è, scrivi SNC. | focus sul campo |
| Telefono | — | Il corriere ha bisogno di un telefono del cliente. | input in linea |
| Validazione generica | Paccofacile chiede altri dati | Mancano: telefono del mittente, email del destinatario. | — |
| Prezzo cambiato | Il prezzo è cambiato | Ora 7,20 € (prima 6,79 €). | Paga 7,20 € e prenota |
| Data non valida | La data di ritiro non è più disponibile | Primo ritiro: giovedì 10 dicembre, mattina. | Usa questa data |
| Pagamento fallito | Spedizione creata ma non pagata | Il credito non è stato scalato. | Paga 6,79 € |
| Esito incerto | Verifico il pagamento | Non so se il pagamento è andato a buon fine. Controllo prima di riprovare. | — (automatico) |
| Non configurato | Spedizioni non configurate | Chiedi a un amministratore di collegare Paccofacile. | (admin) Configura |
| Offline | Sei offline | Le spedizioni richiedono la connessione. | — |

### 12.6 Impostazioni

| Elemento | Testo |
|---|---|
| Voce nav | Spedizioni |
| Card 1 | Collegamento Paccofacile. Descrizione: Le chiavi si generano nell'area Paccofacile, sezione API. |
| Ambiente | Prova · Reale |
| Avviso Reale | In Reale ogni acquisto scala credito vero. |
| Dialog Reale | Passare all'ambiente Reale? Da ora ogni spedizione pagata scala credito vero dal conto Paccofacile. [Passa a Reale] [Annulla] |
| Campi | Account number · Token · API key |
| Segreto | Sostituisci · Mostra · Nascondi |
| Verifica | Verifica collegamento → "Collegato come {nome}. Credito {credito}." |
| Verifica fallita | Le credenziali non funzionano in Prova. Sono chiavi di Reale? |
| Card 2 | Laboratorio. Descrizione: Mittente dei ritorni e destinatario dei ritiri. |
| Campi | Nome sul pacco · Referente · Telefono · Email · Indirizzo |
| Copia | Usa i dati di Azienda |
| Card 3 | Colli per tipo di dispositivo. Descrizione: Precompilano il collo di ogni spedizione. Si possono sempre cambiare. |
| Multi-disco | Peso base · kg in più per disco |
| Card 4 | Corriere e costi |
| Campi | Corriere preferito (Nessuno) · Ritiro: al cliente · Ritorno: al cliente · Documento d'acquisto (Fattura, Ricevuta) · Frequenza fattura (Mensile, Singola) |
| Toast | Impostazioni spedizioni salvate. |
| Chiave Google assente | Autocompletamento indirizzi spento: manca la chiave Google. |

---

## 13. Accessibilità

- **Combobox indirizzo:** `role="combobox"`, `aria-expanded`, `aria-controls`, `aria-activedescendant` (cmdk). Live region `polite` per il numero di risultati e per la scelta fatta. L'attribuzione Google è un'immagine statica fuori dall'ordine di tabulazione, con `alt="Google Maps"`, leggibile dallo screen reader.
- **Invio nel combobox** sceglie e non invia il form. Esc chiude e mantiene il testo. Il focus torna all'input dopo la scelta, poi passa al primo campo mancante se c'è.
- **Badge Verificato/Inserito a mano:** icona + testo, non solo colore. Il gruppo di campi ha `aria-describedby` sul badge.
- **Lista corrieri:** `RadioGroup` con `aria-labelledby="Scegli il corriere"`. Ogni radio ha un nome completo letto in un colpo: "GLS, ritiro mercoledì 9 dicembre mattina, consegna in 2 giorni, 6,79 euro, più economico". Frecce per muoversi. La riquotazione non sposta il focus; se la selezione cambia per forza, la live region lo dice.
- **Skeleton** con `aria-busy="true"` sulla lista e il testo "Calcolo i prezzi…" per lo screen reader.
- **Foglio:** all'apertura il focus va sul titolo (`tabIndex=-1`), non sul primo radio, per far leggere mittente e destinatario. Alla chiusura il focus torna all'elemento che l'ha aperto: bottone "Nuova", oppure il titolo della card se il foglio si è aperto dopo il redirect.
- **Bottone d'acquisto:** il nome accessibile include l'importo. Durante l'acquisto ha `aria-busy` e resta disattivato, così un doppio tocco non può addebitare due volte. Lo stesso vale lato server con una chiave d'idempotenza per spedizione.
- **Rotta:** `role="img"` con `aria-label` descrittivo; le tappe testuali sono `aria-hidden`. Animazione assente con `prefers-reduced-motion`.
- **Stati:** pill con pallino + testo. Contrasto AA in chiaro e in scuro, tinte `-700`/`-300` come `status-badge.tsx`. "Da controllare" usa anche l'icona `AlertTriangle`.
- **Attesa etichetta:** il countdown non si annuncia. Si annuncia una sola volta "Etichetta pronta" o l'errore finale.
- **Target touch** ≥ 44 px (`h-11 md:h-9`), righe corriere da 64 px. Il footer del foglio rispetta `env(safe-area-inset-bottom)`.
- **Importi** leggibili: `formatEuro`, mai "6.79". Il margine negativo ha il segno "−" e il testo "margine negativo" per lo screen reader.
- **Tracking** in `font-mono` con `aria-label` che lo legge a gruppi. Il bottone copia ha il nome "Copia tracking".
- **Lingua:** il logo "Google Maps" ha `lang="en"` e `translate="no"`.

---

## 14. Decisioni aperte (per l'utente)

1. **Voce spedizione nel preventivo.** Proposta: il totale resta un solo importo e si aggiunge un campo "di cui spedizione", visibile al cliente. In alternativa, la spedizione resta fuori dal preventivo e si comunica a parte. Va bene il "di cui"?
2. **Preset colli.** I pesi e le misure di §9 sono stime con imballo. Quali usate davvero, soprattutto per NAS/RAID e server? Volete la busta per SSD e chiavette, che costa meno ma protegge meno?
3. **Etichetta del ritiro al cliente.** Proposta: solo via email in allegato, mai scaricabile dalla pagina pubblica, perché contiene i suoi dati e il link si può inoltrare. Preferite anche il download dalla pagina pubblica?
4. **Data di ritiro.** Proposta: prima data utile preselezionata, con "Cambia data" sui 5 giorni lavorativi successivi. Basta così, o volete scegliere sempre la data e la fascia?
5. **Spedizioni nella barra mobile.** Proposta: nella barra in basso restano 4 voci; Spedizioni sta nel menu e il lavoro del giorno compare in Oggi. Le usate così spesso da volerle come quinta voce in basso?
