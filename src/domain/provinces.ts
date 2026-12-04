/**
 * Italian provinces: plate code ("sigla") → official name and accepted alternative names.
 * Used to normalize the province of an address (Google may return the long form, e.g.
 * "Città metropolitana di Milano", or a bilingual one, "Bolzano/Bozen") to the two letters that
 * Paccofacile wants in `StateOrProvinceCode`.
 */
export const PROVINCES: Record<string, { name: string; aliases?: string[] }> = {
  AG: { name: "Agrigento" },
  AL: { name: "Alessandria" },
  AN: { name: "Ancona" },
  AO: { name: "Aosta", aliases: ["Valle d'Aosta", "Vallée d'Aoste", "Valle d'Aosta/Vallée d'Aoste"] },
  AP: { name: "Ascoli Piceno" },
  AQ: { name: "L'Aquila", aliases: ["Aquila"] },
  AR: { name: "Arezzo" },
  AT: { name: "Asti" },
  AV: { name: "Avellino" },
  BA: { name: "Bari" },
  BG: { name: "Bergamo" },
  BI: { name: "Biella" },
  BL: { name: "Belluno" },
  BN: { name: "Benevento" },
  BO: { name: "Bologna" },
  BR: { name: "Brindisi" },
  BS: { name: "Brescia" },
  BT: { name: "Barletta-Andria-Trani", aliases: ["Barletta Andria Trani", "Barletta"] },
  BZ: { name: "Bolzano", aliases: ["Bozen", "Bolzano/Bozen", "Alto Adige", "Südtirol", "Alto Adige/Südtirol", "South Tyrol"] },
  CA: { name: "Cagliari" },
  CB: { name: "Campobasso" },
  CE: { name: "Caserta" },
  CH: { name: "Chieti" },
  CL: { name: "Caltanissetta" },
  CN: { name: "Cuneo" },
  CO: { name: "Como" },
  CR: { name: "Cremona" },
  CS: { name: "Cosenza" },
  CT: { name: "Catania" },
  CZ: { name: "Catanzaro" },
  EN: { name: "Enna" },
  FC: { name: "Forlì-Cesena", aliases: ["Forli-Cesena", "Forlì Cesena", "Forlì"] },
  FE: { name: "Ferrara" },
  FG: { name: "Foggia" },
  FI: { name: "Firenze", aliases: ["Florence"] },
  FM: { name: "Fermo" },
  FR: { name: "Frosinone" },
  GE: { name: "Genova", aliases: ["Genoa"] },
  GO: { name: "Gorizia" },
  GR: { name: "Grosseto" },
  IM: { name: "Imperia" },
  IS: { name: "Isernia" },
  KR: { name: "Crotone" },
  LC: { name: "Lecco" },
  LE: { name: "Lecce" },
  LI: { name: "Livorno" },
  LO: { name: "Lodi" },
  LT: { name: "Latina" },
  LU: { name: "Lucca" },
  MB: { name: "Monza e della Brianza", aliases: ["Monza e Brianza", "Monza Brianza", "Monza"] },
  MC: { name: "Macerata" },
  ME: { name: "Messina" },
  MI: { name: "Milano", aliases: ["Milan"] },
  MN: { name: "Mantova", aliases: ["Mantua"] },
  MO: { name: "Modena" },
  MS: { name: "Massa-Carrara", aliases: ["Massa Carrara", "Massa e Carrara"] },
  MT: { name: "Matera" },
  NA: { name: "Napoli", aliases: ["Naples"] },
  NO: { name: "Novara" },
  NU: { name: "Nuoro" },
  OR: { name: "Oristano" },
  PA: { name: "Palermo" },
  PC: { name: "Piacenza" },
  PD: { name: "Padova", aliases: ["Padua"] },
  PE: { name: "Pescara" },
  PG: { name: "Perugia" },
  PI: { name: "Pisa" },
  PN: { name: "Pordenone" },
  PO: { name: "Prato" },
  PR: { name: "Parma" },
  PT: { name: "Pistoia" },
  PU: { name: "Pesaro e Urbino", aliases: ["Pesaro-Urbino", "Pesaro Urbino", "Pesaro"] },
  PV: { name: "Pavia" },
  PZ: { name: "Potenza" },
  RA: { name: "Ravenna" },
  RC: { name: "Reggio Calabria", aliases: ["Reggio di Calabria"] },
  RE: { name: "Reggio Emilia", aliases: ["Reggio nell'Emilia"] },
  RG: { name: "Ragusa" },
  RI: { name: "Rieti" },
  RM: { name: "Roma", aliases: ["Rome", "Roma Capitale"] },
  RN: { name: "Rimini" },
  RO: { name: "Rovigo" },
  SA: { name: "Salerno" },
  SI: { name: "Siena" },
  SO: { name: "Sondrio" },
  SP: { name: "La Spezia", aliases: ["Spezia"] },
  SR: { name: "Siracusa", aliases: ["Syracuse"] },
  SS: { name: "Sassari" },
  SU: { name: "Sud Sardegna" },
  SV: { name: "Savona" },
  TA: { name: "Taranto" },
  TE: { name: "Teramo" },
  TN: { name: "Trento", aliases: ["Trentino"] },
  TO: { name: "Torino", aliases: ["Turin"] },
  TP: { name: "Trapani" },
  TR: { name: "Terni" },
  TS: { name: "Trieste" },
  TV: { name: "Treviso" },
  UD: { name: "Udine" },
  VA: { name: "Varese" },
  VB: { name: "Verbano-Cusio-Ossola", aliases: ["Verbano Cusio Ossola", "Verbania"] },
  VC: { name: "Vercelli" },
  VE: { name: "Venezia", aliases: ["Venice"] },
  VI: { name: "Vicenza" },
  VR: { name: "Verona" },
  VT: { name: "Viterbo" },
  VV: { name: "Vibo Valentia" },
  // Sardinian codes of the dissolved (2016) and re-established (2025 regional reform) provinces.
  // TODO: verificare quale sigla accetta Paccofacile per le nuove province sarde.
  CI: { name: "Carbonia-Iglesias", aliases: ["Sulcis Iglesiente"] },
  OG: { name: "Ogliastra" },
  OT: { name: "Olbia-Tempio", aliases: ["Gallura Nord-Est Sardegna", "Gallura"] },
  VS: { name: "Medio Campidano" },
};

/** Lower case, no accents, apostrophes/hyphens/dots as spaces, single spaces. */
function norm(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[''`’.\-_,]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Administrative prefixes before the name (Italian and the English forms Google may return). */
const PREFIXES = [
  "citta metropolitana di",
  "citta metropolitana della",
  "citta metropolitana",
  "provincia autonoma di",
  "provincia autonoma",
  "provincia di",
  "provincia della",
  "provincia del",
  "provincia dell",
  "provincia",
  "libero consorzio comunale di",
  "libero consorzio comunale",
  "metropolitan city of",
  "autonomous province of",
  "free municipal consortium of",
  "province of",
].map(norm);

function stripPrefix(n: string): string {
  for (const p of PREFIXES) {
    if (n.startsWith(p + " ")) return n.slice(p.length + 1).trim();
  }
  return n;
}

const BY_NAME: Map<string, string> = (() => {
  const m = new Map<string, string>();
  for (const [code, p] of Object.entries(PROVINCES)) {
    for (const n of [p.name, ...(p.aliases ?? [])]) {
      m.set(norm(n), code);
      if (n.includes("/")) for (const part of n.split("/")) m.set(norm(part), code);
    }
  }
  return m;
})();

/** True for a known province plate code ("FE"), upper case only. */
export function isProvinceCode(s: string): boolean {
  return /^[A-Z]{2}$/.test(s) && Object.hasOwn(PROVINCES, s);
}

/**
 * Province plate code from a code or a name, or null.
 * Accepts "fe", "FE", "Ferrara", "Provincia di Ferrara", "Città metropolitana di Milano",
 * "Bolzano/Bozen", "Provincia autonoma di Bolzano - Alto Adige", "Libero consorzio comunale di Ragusa", "Metropolitan City of Rome".
 */
export function provinceCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const raw = input.trim();
  if (!raw) return null;
  const up = raw.toUpperCase();
  if (isProvinceCode(up)) return up;
  // bilingual or compound forms: "Bolzano/Bozen", "Provincia autonoma di Bolzano - Alto Adige"
  const candidates = [raw, ...raw.split(/\/|\s+-\s+/)];
  for (const c of candidates) {
    const n = stripPrefix(norm(c));
    const hit = BY_NAME.get(n);
    if (hit) return hit;
  }
  return null;
}
