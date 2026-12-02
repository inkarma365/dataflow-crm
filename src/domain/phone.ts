/** Extension text ("int. 12", "interno 12", "ext. 204") and everything after it. */
const EXTENSION = /(?<![a-z])(?:interno|int|estensione|est|ext)\.?\s*:?\s*\d.*$/i;

/**
 * Normalizes a phone number to WhatsApp digits (no +), or null if invalid.
 *
 * - "+…" and "00…" are international: kept as they are (an Italian landline keeps its 0,
 *   "+39 0532 …" → "390532…").
 * - Without a prefix, digits starting with 39 and 11–12 long (39 + a 9- or 10-digit national
 *   number) are already prefixed; other numbers starting with 3 (mobile) or 0 (landline) get 39.
 *   A 10-digit mobile such as 3931234567 is national, not prefixed.
 * - Extension text is dropped, never appended.
 */
export function toWhatsAppNumber(raw: string | null): string | null {
  if (!raw) return null;
  let s = raw.trim().replace(EXTENSION, "").replace(/[^\d+]/g, "");
  const plus = s.startsWith("+");
  s = (plus ? "+" : "") + s.replace(/\+/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  let digits = s.replace(/\D/g, "");
  if (!s.startsWith("+")) {
    const prefixed = digits.startsWith("39") && digits.length >= 11 && digits.length <= 12;
    if (!prefixed && (digits.startsWith("3") || digits.startsWith("0"))) digits = "39" + digits;
  }
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

/** Every digit of a phone number, extension text excluded. */
export function phoneDigits(raw: string): string {
  return raw.replace(EXTENSION, "").replace(/\D/g, "");
}

/**
 * Digits of a (possibly partial) phone number without the Italian prefix, for search:
 * extension text dropped, every non-digit stripped, "+39" / "0039" removed, and a bare 39 removed
 * when it is followed by a full 9–10 digit national number. Foreign numbers keep their country code.
 */
export function nationalDigits(raw: string): string {
  const s = raw.trim().replace(EXTENSION, "");
  let d = phoneDigits(s);
  if (s.startsWith("+") || s.startsWith("00")) {
    if (s.startsWith("00")) d = d.slice(2);
    return d.startsWith("39") ? d.slice(2) : d;
  }
  return d.startsWith("39") && d.length >= 11 && d.length <= 12 ? d.slice(2) : d;
}

export function buildWhatsAppUrl(phone: string | null, text: string): string | null {
  const n = toWhatsAppNumber(phone);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null;
}
