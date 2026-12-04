/** Italian amounts: "1.250,50" (dot thousands, comma decimals), "250" or "250,5"; also "1250.50". */
const IT_GROUPED = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/;
const IT_PLAIN = /^\d+(?:,\d{1,2})?$/;
const DOT_DECIMAL = /^\d+\.\d{1,2}$/;

/**
 * Euro amount typed by an operator → integer cents, or null when it is not a valid amount.
 * "1.250" is read the Italian way (1250 €); negative numbers and more than 2 decimals are invalid.
 */
export function parseEuro(raw: string): number | null {
  const s = raw.replace(/€/g, "").replace(/\s+/g, "");
  let int: string;
  let dec: string;
  if (IT_GROUPED.test(s) || IT_PLAIN.test(s)) {
    [int, dec = ""] = s.replace(/\./g, "").split(",");
  } else if (DOT_DECIMAL.test(s)) {
    [int, dec] = s.split(".");
  } else {
    return null;
  }
  const cents = Number(int) * 100 + Number(dec.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

/** Cents → the editable form "1250,50" (no thousands separator, no symbol). */
export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2).replace(".", ",");
}

const API_DECIMAL = /^(-)?(\d+)(?:\.(\d+))?$/;

/**
 * Decimal amount from an API ("6.79", "6.7", "6", 5.57, "-1.20") → integer cents, parsed on the
 * digits (never `parseFloat(x) * 100`). A third decimal and beyond rounds half away from zero.
 * Throws on anything else (empty, comma decimals, exponent, NaN).
 */
export function toCents(value: string | number): number {
  const s = typeof value === "number" ? (Number.isFinite(value) ? String(value) : "") : value.trim();
  const m = API_DECIMAL.exec(s);
  if (!m) throw new Error(`Importo non valido: ${JSON.stringify(value)}`);
  const [, minus, int, dec = ""] = m;
  const two = dec.padEnd(2, "0").slice(0, 2);
  let cents = Number(int) * 100 + Number(two);
  if (dec.length > 2 && Number(dec[2]) >= 5) cents += 1;
  if (!Number.isSafeInteger(cents)) throw new Error(`Importo non valido: ${JSON.stringify(value)}`);
  return minus && cents !== 0 ? -cents : cents;
}
