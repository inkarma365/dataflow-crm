/**
 * Public tracking page per carrier (Paccofacile has no tracking endpoint). Carrier names as
 * Paccofacile writes them (`carrier` in the quote, `carrier_name` in service/carriers), compared
 * without case, spaces or punctuation. Without an entry the UI shows the number only.
 *
 * Every format below was checked on the carrier's own site (December 2026). Not listed on purpose:
 * - DPD: the old tracking.dpd.de link lands on a data-protection page and loses the number;
 * - Nexive: part of Poste Italiane since 2021, no public format of its own could be verified.
 */
type Template = (n: string) => string;

// route `/risultati-spedizioni/:codici` of the "Cerca spedizioni" app on poste.it
const poste: Template = (n) => `https://www.poste.it/cerca/index.html#/risultati-spedizioni/${n}`;

const TRACKING_URLS: Record<string, Template> = {
  // ups.com's own tracking pages use `tracknum`
  UPS: (n) => `https://www.ups.com/track?loc=it_IT&tracknum=${n}`,
  // the sample tracking link of FedEx's developer documentation
  FEDEX: (n) => `https://www.fedex.com/apps/fedextrack/?action=track&tracknumbers=${n}&cntry_code=it`,
  // the "share" link built by TNT's tracking application
  TNT: (n) => `https://www.tnt.com/track?cons=${n}&searchType=CON&source=share`,
  // `submit` + `tracking-id` of the dhl.com tracking pages
  DHL: (n) => `https://www.dhl.com/it-it/home/tracking.html?submit=1&tracking-id=${n}`,
  // the search page copies `match` into its field
  GLS: (n) => `https://gls-group.com/IT/it/servizi-online/ricerca-spedizioni/?match=${n}`,
  // the two GET forms of BRT's search: BRTcode (14 or 19 digits), else shipment number
  BRT: (n) =>
    /^(\d{14}|\d{19})$/.test(n)
      ? `https://vas.brt.it/vas/sped_det_show.htm?referer=sped_numspe_par.htm&brtCode=${n}`
      : `https://vas.brt.it/vas/sped_det_show.hsm?referer=sped_numspe_par.htm&Nspediz=${n}`,
  // SDA shipments are searched only on poste.it since May 2024 (sda.it redirects there)
  SDA: poste,
  POSTEITALIANE: poste,
  // the Italian tracking link of InPost's developer portal
  INPOST: (n) => `https://inpost.it/trova-il-tuo-pacco?number=${n}`,
};

const ALIASES: Record<string, string> = {
  POSTE: "POSTEITALIANE",
  POSTEDELIVERY: "POSTEITALIANE",
  POSTEDELIVERYBUSINESS: "POSTEITALIANE",
  SDAEXPRESSCOURIER: "SDA",
  GLSITALY: "GLS",
  GLSITALIA: "GLS",
  BARTOLINI: "BRT",
  BRTBARTOLINI: "BRT",
  INPOSTITALIA: "INPOST",
  DHLEXPRESS: "DHL",
  FEDEXEXPRESS: "FEDEX",
  FEDEXTNT: "FEDEX",
  TNTEXPRESS: "TNT",
  TNTFEDEX: "TNT",
};

function carrierKey(carrier: string): string {
  const k = carrier.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return ALIASES[k] ?? k;
}

/** Tracking page of `number` with `carrier`, or null (unknown carrier, empty number). */
export function trackingUrl(carrier: string | null | undefined, number: string | null | undefined): string | null {
  const n = number?.trim();
  if (!carrier || !n) return null;
  const tpl = TRACKING_URLS[carrierKey(carrier)];
  return tpl ? tpl(encodeURIComponent(n)) : null;
}
