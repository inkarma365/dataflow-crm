/**
 * "Novità": what changed, told to the people who use the CRM. The technical changelog is
 * CHANGELOG.md. For every change a user can notice, add a release at the top with the next `n`
 * (never renumber or reuse one: it is what each account remembers as "already read").
 *
 * Write for someone who is not a developer: what they can do now, where, in everyday words.
 */

export type NewsRole = "admin" | "user";

export type NewsItem = {
  title: string;
  text: string;
  /** Settings and other things only an administrator can act on. */
  adminOnly?: boolean;
};

export type NewsRelease = {
  /** Strictly increasing release number. */
  n: number;
  /** `YYYY-MM-DD`. */
  date: string;
  title: string;
  items: NewsItem[];
};

/** Newest first. */
export const NEWS: readonly NewsRelease[] = [
  {
    n: 2,
    date: "2026-12-05",
    title: "Email ai clienti e novità in evidenza",
    items: [
      {
        title: "Le email ai clienti ora partono",
        text: "Gli avvisi via email partono dall'indirizzo info@data-flow.pro. Nella pratica vedi se il messaggio è stato inviato; se compare «errore», avvisa il cliente in un altro modo.",
      },
      {
        title: "Le novità, spiegate qui",
        text: "Quando cambia qualcosa, si apre questa finestra. Puoi rileggere tutto quando vuoi dal menu con il tuo nome, alla voce «Novità».",
      },
      {
        title: "Se cambi il conto delle spedizioni",
        text: "Le spedizioni create con il conto Paccofacile precedente non si pagano più dal CRM: annullale e creane di nuove.",
        adminOnly: true,
      },
    ],
  },
  {
    n: 1,
    date: "2026-12-04",
    title: "Spedizioni e lista «Da fare»",
    items: [
      {
        title: "Metti in ordine le cose da fare",
        text: "Nella pagina «Oggi» trascina le schede di «Da fare» nell'ordine che preferisci. L'ordine vale solo per te; con «Ordine automatico» torni a quello proposto dal CRM.",
      },
      {
        title: "Attivare le spedizioni",
        text: "Per usare le spedizioni inserisci i dati del conto Paccofacile in Impostazioni › Spedizioni. Finché non lo fai, non si spende nulla.",
        adminOnly: true,
      },
      {
        title: "Ritiri e spedizioni dalla pratica",
        text: "Quando le spedizioni sono attive, puoi far ritirare un dispositivo dal cliente o rispedirlo: scegli il pacco, il corriere e il giorno, vedi il prezzo e segui il viaggio.",
      },
      {
        title: "Il cliente resta informato",
        text: "Quando serve, il cliente riceve per email l'etichetta da attaccare al pacco e può controllare la spedizione dalla sua pagina.",
      },
      {
        title: "Quanto costa spedire",
        text: "La pagina «Spedizioni» riassume la spesa del mese. Nel preventivo si può indicare quanta parte riguarda la spedizione.",
      },
      {
        title: "Indirizzi più ordinati",
        text: "L'indirizzo del cliente ha caselle separate per via, civico, CAP, città e provincia. Quelli scritti prima restano: completali quando devi spedire.",
      },
    ],
  },
];

export const LATEST_NEWS = NEWS[0].n;

/** What this role can read, newest first. */
export function newsFor(role: NewsRole, releases: readonly NewsRelease[] = NEWS): NewsRelease[] {
  return releases
    .map((r) => ({ ...r, items: r.items.filter((i) => role === "admin" || !i.adminOnly) }))
    .filter((r) => r.items.length > 0);
}

/** Releases newer than the last one the account has read (0: none yet). */
export function unseenNews(lastSeen: number, role: NewsRole, releases: readonly NewsRelease[] = NEWS): NewsRelease[] {
  return newsFor(role, releases).filter((r) => r.n > lastSeen);
}
