/**
 * Public tracking page per carrier (Paccofacile has no tracking endpoint). `{n}` is the tracking
 * number, URI-encoded. Carrier names as Paccofacile writes them (`carrier` in the quote,
 * `carrier_name` in service/carriers), compared without case, spaces or punctuation.
 * Without an entry the UI shows the number only.
 */
const TRACKING_URLS: Record<string, string> = {
  UPS: "https://www.ups.com/track?loc=it_IT&tracknum={n}",
  FEDEX: "https://www.fedex.com/fedextrack/?trknbr={n}",
  DHL: "https://www.dhl.com/it-it/home/tracking/tracking-express.html?submit=1&tracking-id={n}",
  // TODO: verificare (pagina di ricerca spedizioni GLS Italia)
  GLS: "https://gls-group.com/IT/it/servizi-online/ricerca-spedizioni/?match={n}",
  // TODO: verificare (BRT accetta anche il riferimento mittente; qui il numero di spedizione)
  BRT: "https://vas.brt.it/vas/sped_det_show.hsm?referer=sped_numspe_par.htm&Nspediz={n}",
  // TODO: verificare (SDA, lettera di vettura)
  SDA: "https://www.sda.it/wps/portal/Servizi_online/dettaglio-spedizione?locale=it&tracing.letteraVettura={n}",
  // TODO: verificare (TNT ora è FedEx)
  TNT: "https://www.tnt.com/express/it_it/site/shipping-tools/tracking.html?searchType=con&cons={n}",
  // TODO: verificare
  POSTEITALIANE: "https://www.poste.it/cerca/index.html#/risultati-spedizioni/{n}",
  // TODO: verificare
  INPOST: "https://inpost.it/trova-il-tuo-pacco?number={n}",
  // TODO: verificare
  DPD: "https://tracking.dpd.de/status/it_IT/parcel/{n}",
};

const ALIASES: Record<string, string> = { POSTE: "POSTEITALIANE", TNTEXPRESS: "TNT", FEDEXTNT: "FEDEX", BARTOLINI: "BRT" };

function carrierKey(carrier: string): string {
  const k = carrier.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return ALIASES[k] ?? k;
}

/** Tracking page of `number` with `carrier`, or null (unknown carrier, empty number). */
export function trackingUrl(carrier: string | null | undefined, number: string | null | undefined): string | null {
  const n = number?.trim();
  if (!carrier || !n) return null;
  const tpl = TRACKING_URLS[carrierKey(carrier)];
  return tpl ? tpl.replace("{n}", encodeURIComponent(n)) : null;
}
