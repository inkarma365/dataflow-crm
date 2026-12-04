# Google Places per l'autocompletamento indirizzi (ricerca, dicembre 2026)

Metodo: lettura delle pagine ufficiali Google (URL in fondo a ogni sezione). Dove un punto NON e' confermato dalla documentazione e' marcato **[DA VERIFICARE]**; in particolare il comportamento degli addressComponents italiani non e' documentato da Google e va verificato con una chiamata reale (vedi sez. 3).

## 0. Sintesi

Raccomandazione: **Places API (New) via REST lato server** (route handler Next.js come proxy: `places:autocomplete` + `Place Details`) con **UI custom shadcn (Command/cmdk)** e session token UUID generato dal client. Niente Maps JS API, niente CSP da allargare, chiave segreta mai nel browser. Costo atteso: ~0 EUR/mese (dentro le soglie gratuite).

---

## 1. Quale API usare

| Opzione | Stato (dic 2026) | Pro | Contro |
|---|---|---|---|
| Places API (New) REST `places:autocomplete` + Place Details | Attuale, raccomandata | Nessun JS di terze parti; chiave server-side; UI 100% custom; CSP invariata (`connect-src 'self'`); controllo completo su field mask e session token | Devi gestire tu token, debounce, attribuzione, errori |
| `PlaceAutocompleteElement` (Maps JS, libreria `places`) | Attuale, GA, e' il successore del widget legacy | Zero codice di sessione (token gestiti dal widget); localizzazione automatica | Web component con shadow DOM: stile poco personalizzabile, difficile farlo coerente con shadcn/dark mode; carica script Google (CSP + chiave browser); evento `gmp-select` + `fetchFields`; meno controllo su UX tastiera/PWA |
| `AutocompleteSuggestion.fetchAutocompleteSuggestions` (Maps JS, client) | Attuale | UI custom + token gestiti con `AutocompleteSessionToken`; `place.fetchFields()` chiude la sessione senza passare il token | Richiede comunque caricare Maps JS (CSP, chiave browser); piu' superficie rispetto al proxy |
| `google.maps.places.Autocomplete` (legacy) | **Non disponibile ai nuovi clienti dal 1 marzo 2025** (deprecato); Google dichiara nessuna data di dismissione ma preavviso di almeno 12 mesi | - | Da non usare: progetti nuovi non possono abilitare Places API legacy (per i vecchi serve attivazione separata) |

Punti chiave:
- Il widget legacy e' deprecato dal 2025-03-01; migrazione: `componentRestrictions` -> `includedRegionCodes`, `types` -> `includedPrimaryTypes`, `gmp-requesterror` -> `gmp-error`.
- Il Place Details legacy / Places API legacy non puo' piu' essere abilitato su progetti nuovi: usare solo gli endpoint `places.googleapis.com/v1/...`.
- Per un CRM autenticato con 2-3 operatori un proxy server-side e' gratuito in termini di complessita' (basta un route handler) e rimuove i due problemi tipici del widget: stile e CSP.

Fonti:
- https://developers.google.com/maps/documentation/places/web-service/place-autocomplete
- https://developers.google.com/maps/documentation/javascript/place-autocomplete-new
- https://developers.google.com/maps/documentation/javascript/place-autocomplete-data
- https://developers.google.com/maps/documentation/javascript/legacy/places-migration-ac-widget
- https://issuetracker.google.com/issues/401460263 (stato deprecazione)

---

## 2. Session token e costi

### Funzionamento (API New)
- Il token e' una stringa generata da te (consigliato UUID v4). Va passato in tutte le richieste `places:autocomplete` della ricerca e nella successiva `Place Details` del posto scelto: la Place Details **chiude** la sessione; poi serve un token nuovo.
- Un token non va riusato (riuso = fatturato come senza token). Tutte le chiamate della sessione devono usare chiavi dello stesso progetto Cloud.
- Con la Maps JS (widget o `fetchAutocompleteSuggestions`) il token e' `AutocompleteSessionToken`, e `fetchFields()` chiude la sessione (token implicito).
- Se l'utente non seleziona entro pochi minuti, la sessione e' abbandonata: le richieste sono fatturate a tariffa "Autocomplete Requests".

### SKU e regole di fatturazione (dalla pagina SKU details)
- **Autocomplete Requests**: richiesta senza token, token non valido/scaduto, sessione abbandonata.
- **Autocomplete Session Usage**: richiesta con token. Se la sessione termina con Place Details **Essentials** (o campi solo Essentials/Pro), le **prime 12** richieste autocomplete della sessione sono fatturate a tariffa Autocomplete Requests, le successive a Session Usage (che nel listino risulta senza costo, illimitato).
- Se la sessione termina con Place Details **IDs Only**, equivale a nessuna sessione: ogni richiesta e' fatturata singolarmente. Quindi per chiudere la sessione vanno chiesti campi Essentials (`addressComponents`).
- Google suggerisce che, se l'utente seleziona in media entro ~4 richieste e servono solo indirizzo/coordinate, puo' convenire per-request + Geocoding; non lo consiglio qui: la differenza e' irrilevante ai nostri volumi.

### Listino (USD per 1.000 eventi, pagina pricing consultata a dic 2026)
| SKU | Soglia gratuita/mese | Fino a 100k |
|---|---|---|
| Autocomplete Requests (Essentials) | 10.000 | 2,83 |
| Autocomplete Session Usage | illimitata | - |
| Place Details Essentials IDs Only | illimitata | - |
| Place Details Essentials (include `addressComponents`, `formattedAddress`, `location`, `postalAddress`) | 10.000 | 5,00 |
| Place Details Pro (es. `displayName`) | 5.000 | 17,00 |
| Place Details Enterprise | 1.000 | 20,00 |

Le soglie sono per SKU, mensili, aggregate sul billing account.

### Stima per ~50 indirizzi/giorno
- ~50 x 30 = 1.500 sessioni/mese (al massimo; ~1.100 su giorni lavorativi).
- Place Details Essentials: 1.500 chiamate < 10.000 gratuite -> **0 USD**.
- Autocomplete Requests: con debounce 300 ms e minimo 3 caratteri, 4-8 richieste/sessione -> 6.000-12.000/mese. Nel peggiore dei casi 12.000 - 10.000 = 2.000 x 2,83/1000 = **~5,7 USD/mese**; tipicamente 0.
- Conclusione: **0-6 USD/mese**. Importante comunque impostare quota giornaliera e alert di budget in Cloud Console.

Fonti:
- https://developers.google.com/maps/billing-and-pricing/pricing
- https://developers.google.com/maps/billing-and-pricing/sku-details/places.md.txt
- https://developers.google.com/maps/documentation/places/web-service/session-tokens (nota: la pagina letta descrive il modello legacy, il principio del token e' lo stesso)
- https://developers.google.com/maps/documentation/places/web-service/place-details

---

## 3. Field mask minimo e mapping verso Paccofacile

### Field mask
- Place Details: `X-Goog-FieldMask: addressComponents,formattedAddress` (entrambi Place Details Essentials; nessun costo superiore). Senza spazi. Obbligatoria: senza mask la chiamata fallisce; evitare `*`.
- `location` e' anch'esso Essentials (nessun costo extra) ma **non serve** per Paccofacile; per i termini Google le coordinate si possono tenere in cache solo 30 giorni, quindi evitarle e' piu' semplice.
- Non chiedere `displayName` (Pro, 17 USD/1000) ne' `id` da solo (IDs Only chiuderebbe la sessione a tariffa per-request).
- Autocomplete (mask opzionale ma consigliata): `suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat`

Formato `addressComponents[]`: `{ longText, shortText, types[], languageCode }`.

### Mapping per l'Italia
La documentazione Google **non** descrive la gerarchia amministrativa italiana (nessuna fonte ufficiale trovata). Mapping basato sul comportamento noto dell'API, **[DA VERIFICARE con 10-20 indirizzi reali prima del rilascio]**:

| Campo Paccofacile | Componente Google | Note |
|---|---|---|
| iso_code | `country` -> `shortText` | "IT" |
| postal_code | `postal_code` -> `longText` | puo' mancare per risultati solo-via |
| city | `administrative_area_level_3` -> `longText`, fallback `locality` | in Italia level_3 e' il Comune; `locality` di solito coincide ma per frazioni puo' essere la frazione |
| StateOrProvinceCode | `administrative_area_level_2` -> `shortText` | atteso la sigla ("LT", "MI", "RM"); il longText puo' essere "Latina" o "Citta' metropolitana di Milano"; validare con regex `^[A-Z]{2}$` e, se non rispetta, fallback a tabella province ISTAT/ISO 3166-2:IT |
| address | `route` -> `longText` | |
| building_number | `street_number` -> `longText` | puo' contenere "12/A", "12bis" |
| administrative_area_level_1 | regione | non serve |

### Casi limite
- **Senza civico**: Google puo' restituire solo `route`. Campo civico obbligatorio in UI: se vuoto lasciarlo editabile (accettare "SNC") e non bloccare la selezione. Verificare con Paccofacile se "SNC" e' accettato.
- **Frazioni**: `locality`/`sublocality` possono essere la frazione; usare level_3 come Comune e mostrare la frazione come nota. Campo `city` sempre modificabile.
- **CAP multipli (Roma, Milano, ecc.)**: per i risultati a livello via Google restituisce un solo CAP, possibile CAP generico di citta' (es. 00100) o assente se la via ne copre piu' d'uno; usare il CAP solo se presente, altrimenti campo manuale con avviso.
- **Localita' straniere**: se `includedRegionCodes` e' solo "it" non capita. Se si apre all'UE, `administrative_area_level_2` non e' una sigla affidabile (es. Spagna, Francia): richiedere il codice provincia manualmente quando `country != IT`.
- Verifica finale: l'operatore vede sempre i campi spezzati e modificabili prima del salvataggio (l'autocompletamento e' un suggerimento).

Fonti:
- https://developers.google.com/maps/documentation/places/web-service/place-details
- https://developers.google.com/maps/documentation/places/web-service/data-fields
- https://developers.google.com/maps/documentation/places/web-service/place-types

---

## 4. Restrizioni

Parametri `places:autocomplete` (REST):
- `includedRegionCodes: ["it"]` (max 15 codici ccTLD a 2 lettere; per UE: `["it","fr","de","es",...]`). Nota: con `includedRegionCodes` non vengono restituite query prediction (va bene: ci servono indirizzi).
- `languageCode: "it"` (BCP-47; ha effetto lieve); se omesso usa `Accept-Language` e poi `en`. In Place Details passare anche `languageCode=it` e `regionCode=IT` per avere nomi italiani coerenti.
- `locationBias`: cerchio (raggio 0-50.000 m) o rettangolo; solo preferenza, non esclusione. Incompatibile con `locationRestriction`. Opzionale: centrare sulla sede degli operatori (es. Latina) per favorire i risultati locali; senza bias usa il bias da IP.
- `includedPrimaryTypes` (max 5): opzionale per escludere i POI, es. `["street_address","route","premise","subpremise"]` **[DA VERIFICARE]** che l'elenco sia accettato e non tolga risultati a livello civico; in caso contrario ometterlo.
- Max 5 predizioni per risposta.
- Per la Maps JS gli equivalenti sono `includedRegionCodes`, `language`, `region`, `locationBias`.

Fonti: https://developers.google.com/maps/documentation/places/web-service/place-autocomplete ; https://developers.google.com/maps/documentation/javascript/place-autocomplete-data

---

## 5. Sicurezza, CSP, attribuzione, termini

### Chiavi
- **Opzione raccomandata**: chiave **server** con restrizione **IP** (IP pubblico del server self-hosted) + restrizione API a "Places API (New)" soltanto. Google indica le restrizioni IP come soluzione migliore per le applicazioni server, e il proxy come soluzione se le restrizioni per referrer non bastano.
- Se invece si usasse la Maps JS: chiave browser con restrizione **Websites/HTTP referrer** (`https://crm.tuodominio.it/*`) + API restriction (Maps JavaScript API e Places API (New)). I referrer possono essere oscurati dai browser; i path completi sono inaffidabili. Non condividere la stessa chiave fra server e browser.
- Chiave in variabile d'ambiente (`GOOGLE_PLACES_API_KEY`), mai `NEXT_PUBLIC_`. Impostare quota giornaliera e budget alert.
- Il route handler deve richiedere la sessione utente del CRM e fare rate limiting (anche semplice) per non diventare un proxy aperto.

### CSP
- **Con il proxy: nessuna modifica** (le chiamate vanno a `'self'`).
- Se si carica la Maps JS API (documentazione ufficiale, CSP strict con nonce):
  - `script-src 'nonce-XXX' 'strict-dynamic' https: 'unsafe-eval' blob:` (il nonce va anche sul tag di caricamento; in Next.js servono nonce via middleware/proxy)
  - `connect-src 'self' *.googleapis.com *.google.com *.gstatic.com data: blob:`
  - `img-src 'self' *.googleapis.com *.gstatic.com *.google.com *.googleusercontent.com data:`
  - `style-src 'nonce-XXX' fonts.googleapis.com`, `font-src fonts.gstatic.com`, `frame-src *.google.com`, `worker-src blob:`
  - Nota: `'unsafe-eval'` richiesto indebolisce la CSP: motivo ulteriore per preferire il proxy.
- Se si mostra il logo attribuzione come immagine servita da noi (self-hosted) basta `img-src 'self'`; se lo si carica da Google serve il dominio.
- Fonte: https://developers.google.com/maps/documentation/javascript/content-security-policy

### Attribuzione
- Il widget Google e' automaticamente a norma. Con UI custom (proxy) la regola e' quella generale delle policy Places: l'attribuzione deve essere il **logo Google Maps** quando possibile, o il testo "Google Maps" se manca spazio; testo non modificato, senza traduzione (`translate="no"`), font Roboto 400 12-16sp, colore bianco/#1F1F1F/#5E5E5E, vicino alla parte alta o bassa dello stesso contenitore (la lista suggerimenti), logo alto 16-19dp. Per le nuove implementazioni la dicitura e' "Google Maps" (la vecchia "Powered by Google" e' ancora tollerata per implementazioni esistenti). Le pagine lette non contengono una regola specifica "Powered by Google" per l'autocomplete senza mappa: **mostrare comunque "Google Maps" in fondo alla lista suggerimenti** (costo zero, rischio zero).
- Fonte: https://developers.google.com/maps/documentation/places/web-service/policies

### Termini d'uso e salvataggio nel DB
- Eccezione esplicita nelle policy ("Autocomplete for end user addresses"): quando l'utente usa l'autocomplete per digitare un indirizzo, **l'indirizzo selezionato dall'utente non e' soggetto alle restrizioni sul Google Maps Content**. Quindi si puo' salvare nel DB l'indirizzo scelto (e confermato/editato dall'operatore) per le spedizioni. L'eccezione NON copre la lista dei suggerimenti (non memorizzarla/cacheare le predizioni) ne' altre ricerche POI/indirizzo di altre API.
- `place_id`: memorizzabile a tempo indeterminato (esente dalle restrizioni di cache); Google consiglia di aggiornarlo se piu' vecchio di 12 mesi (Place Details con solo `id`; `NOT_FOUND` = obsoleto). Utile come riferimento ma non indispensabile.
- Latitudine/longitudine: cache solo temporanea, max 30 giorni consecutivi, poi da cancellare. Non richiederle e non salvarle (non servono a Paccofacile).
- Non salvare altri contenuti Google (nomi attivita', recensioni, ecc.).
- Non usare i dati Places con mappe non Google (B.15.2).
- Fonti: https://developers.google.com/maps/documentation/places/web-service/policies ; https://developers.google.com/maps/documentation/places/web-service/place-id ; https://cloud.google.com/maps-platform/terms/maps-service-terms (sez. A.3, B.15; pagina letta per i primi 100k caratteri su 128k)

---

## 6. Raccomandazione e scheletro

### Raccomandazione
1. Proxy REST server-side con Places API (New): chiave IP-restricted, nessun cambio CSP, UI Command (cmdk) coerente con shadcn.
2. Session token UUID v4 generato nel client (`crypto.randomUUID()`), rigenerato dopo ogni selezione.
3. Place Details con mask `addressComponents,formattedAddress` (Essentials) per chiudere correttamente la sessione.
4. `includedRegionCodes:["it"]`, `languageCode:"it"`; toggle opzionale "estero" che allarga a UE e rende manuale la provincia.
5. Campi Paccofacile sempre editabili dopo la selezione; validazione sigla provincia con regex + fallback tabella.
6. "Google Maps" in fondo alla lista; salvare in DB solo i campi confermati (+ eventualmente `place_id`), niente lat/lng.
7. Prima del rilascio: test su 15-20 indirizzi italiani (frazioni, Roma, Milano, senza civico, civici con lettera) per confermare il mapping `administrative_area_level_2`.

### Route handler: `app/api/places/autocomplete/route.ts`
```ts
import { NextRequest, NextResponse } from "next/server";
// import { requireSession } from "@/lib/auth"; // adattare all'auth del CRM

const KEY = process.env.GOOGLE_PLACES_API_KEY!;

export async function POST(req: NextRequest) {
  // await requireSession(req);
  const { input, sessionToken } = await req.json();
  if (typeof input !== "string" || input.trim().length < 3 || !sessionToken) {
    return NextResponse.json({ suggestions: [] });
  }
  const r = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": KEY,
      "X-Goog-FieldMask":
        "suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat",
    },
    body: JSON.stringify({
      input,
      sessionToken,
      languageCode: "it",
      regionCode: "it",
      includedRegionCodes: ["it"],
      // locationBias: { circle: { center: { latitude: 41.47, longitude: 12.90 }, radius: 50000 } },
    }),
    cache: "no-store",
  });
  if (!r.ok) return NextResponse.json({ suggestions: [] }, { status: 502 });
  return NextResponse.json(await r.json());
}
```

### `app/api/places/details/route.ts`
```ts
import { NextRequest, NextResponse } from "next/server";
const KEY = process.env.GOOGLE_PLACES_API_KEY!;

export async function GET(req: NextRequest) {
  const placeId = req.nextUrl.searchParams.get("placeId");
  const sessionToken = req.nextUrl.searchParams.get("sessionToken");
  if (!placeId || !/^[\w-]+$/.test(placeId) || !sessionToken)
    return NextResponse.json({ error: "bad request" }, { status: 400 });
  const url = new URL(`https://places.googleapis.com/v1/places/${placeId}`);
  url.searchParams.set("sessionToken", sessionToken);
  url.searchParams.set("languageCode", "it");
  url.searchParams.set("regionCode", "IT");
  const r = await fetch(url, {
    headers: { "X-Goog-Api-Key": KEY, "X-Goog-FieldMask": "addressComponents,formattedAddress" },
    cache: "no-store",
  });
  if (!r.ok) return NextResponse.json({ error: "upstream" }, { status: 502 });
  return NextResponse.json(await r.json());
}
```

### Mapping (`lib/places-mapping.ts`)
```ts
type Comp = { longText: string; shortText: string; types: string[] };
const get = (c: Comp[], t: string) => c.find((x) => x.types.includes(t));

export function toPaccofacile(components: Comp[]) {
  const prov = get(components, "administrative_area_level_2")?.shortText ?? "";
  return {
    iso_code: get(components, "country")?.shortText ?? "IT",
    postal_code: get(components, "postal_code")?.longText ?? "",
    city:
      get(components, "administrative_area_level_3")?.longText ??
      get(components, "locality")?.longText ?? "",
    StateOrProvinceCode: /^[A-Z]{2}$/.test(prov) ? prov : "", // altrimenti: fallback tabella province / input manuale
    address: get(components, "route")?.longText ?? "",
    building_number: get(components, "street_number")?.longText ?? "",
  };
}
```

### Componente client (`components/address-autocomplete.tsx`)
```tsx
"use client";
import * as React from "react";
import { Command, CommandInput, CommandList, CommandItem, CommandEmpty } from "@/components/ui/command";
import { toPaccofacile } from "@/lib/places-mapping";

type Suggestion = { placeId: string; main: string; secondary?: string };
export type AddressValue = ReturnType<typeof toPaccofacile> & { formatted: string; place_id: string };

export function AddressAutocomplete({ onSelect }: { onSelect: (v: AddressValue) => void }) {
  const [q, setQ] = React.useState("");
  const [items, setItems] = React.useState<Suggestion[]>([]);
  const token = React.useRef(crypto.randomUUID());
  const ctl = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    if (q.trim().length < 3) { setItems([]); return; }
    const t = setTimeout(async () => {
      ctl.current?.abort();
      ctl.current = new AbortController();
      try {
        const res = await fetch("/api/places/autocomplete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ input: q, sessionToken: token.current }),
          signal: ctl.current.signal,
        });
        const data = await res.json();
        setItems(
          (data.suggestions ?? [])
            .filter((s: any) => s.placePrediction)
            .map((s: any) => ({
              placeId: s.placePrediction.placeId,
              main: s.placePrediction.structuredFormat?.mainText?.text ?? s.placePrediction.text.text,
              secondary: s.placePrediction.structuredFormat?.secondaryText?.text,
            })),
        );
      } catch (e) { if ((e as Error).name !== "AbortError") setItems([]); }
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  async function pick(s: Suggestion) {
    const res = await fetch(
      `/api/places/details?placeId=${encodeURIComponent(s.placeId)}&sessionToken=${token.current}`,
    );
    const d = await res.json();
    token.current = crypto.randomUUID(); // sessione chiusa dalla Details
    setItems([]);
    onSelect({ ...toPaccofacile(d.addressComponents ?? []), formatted: d.formattedAddress, place_id: s.placeId });
  }

  return (
    <Command shouldFilter={false} aria-label="Cerca indirizzo">
      <CommandInput value={q} onValueChange={setQ} placeholder="Via, civico, citta'..." />
      <CommandList>
        <CommandEmpty>Nessun risultato</CommandEmpty>
        {items.map((s) => (
          <CommandItem key={s.placeId} value={s.placeId} onSelect={() => pick(s)}>
            <span>{s.main}</span>
            {s.secondary && <span className="ml-2 text-muted-foreground">{s.secondary}</span>}
          </CommandItem>
        ))}
        {items.length > 0 && (
          <div className="px-2 py-1 text-xs text-muted-foreground" translate="no">Google Maps</div>
        )}
      </CommandList>
    </Command>
  );
}
```

### Formato field mask (riepilogo)
- Autocomplete: `suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat`
- Details: `addressComponents,formattedAddress` (Essentials)

### Alternativa se si volesse evitare il proxy
`PlaceAutocompleteElement` con `includedRegionCodes:['it']`, evento `gmp-select` -> `placePrediction.toPlace().fetchFields({fields:['addressComponents','formattedAddress']})`; costi di CSP e di stile come in sez. 1 e 5.

## Elenco fonti
- https://developers.google.com/maps/documentation/places/web-service/place-autocomplete
- https://developers.google.com/maps/documentation/places/web-service/place-details
- https://developers.google.com/maps/documentation/places/web-service/data-fields
- https://developers.google.com/maps/documentation/places/web-service/session-tokens
- https://developers.google.com/maps/documentation/places/web-service/policies
- https://developers.google.com/maps/documentation/places/web-service/place-id
- https://developers.google.com/maps/documentation/javascript/place-autocomplete-new
- https://developers.google.com/maps/documentation/javascript/place-autocomplete-data
- https://developers.google.com/maps/documentation/javascript/legacy/places-migration-ac-widget
- https://developers.google.com/maps/documentation/javascript/content-security-policy
- https://developers.google.com/maps/billing-and-pricing/pricing
- https://developers.google.com/maps/billing-and-pricing/sku-details/places.md.txt
- https://developers.google.com/maps/api-security-best-practices
- https://cloud.google.com/maps-platform/terms/maps-service-terms
- https://issuetracker.google.com/issues/401460263
