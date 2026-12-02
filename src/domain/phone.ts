/** Extension text ("int. 12", "interno 12", "ext 204", "x12", "#12") and everything after it. */
const EXTENSION = /(?<![a-z])(?:interno|int|estensione|est|ext|x|#)\.?\s*:?\s*\d.*$/i;

/**
 * Without "+" or "00": do the digits already start with the Italian 39?
 * - "39" typed as a group of its own ("39 06 12345", "39-02-…") is a country code;
 * - 39 + a 9- or 10-digit national number (11–12 digits in all);
 * - 39 followed by a landline's 0, at any length except 10: 390… with 10 digits is read as a
 *   national mobile (390 is a mobile prefix), so "3902123456" stays ambiguous and gets 39.
 * A 10-digit mobile such as 3931234567 is national, not prefixed.
 */
function hasBareItalianPrefix(raw: string, digits: string): boolean {
  if (!digits.startsWith("39")) return false;
  if (digits.length > 2 && /^39[\s./-]/.test(raw.trim())) return true;
  if (digits.length >= 11 && digits.length <= 12) return true;
  return digits.startsWith("390") && digits.length !== 10;
}

/**
 * Normalizes a phone number to WhatsApp digits (no +), or null if invalid.
 *
 * - "+…" and "00…" are international: kept as they are (an Italian landline keeps its 0,
 *   "+39 0532 …" → "390532…").
 * - Without a prefix, digits that already carry 39 are kept (see `hasBareItalianPrefix`); other
 *   numbers starting with 3 (mobile) or 0 (landline) get 39.
 * - Extension text is dropped, never appended.
 */
export function toWhatsAppNumber(raw: string | null): string | null {
  if (!raw) return null;
  const text = raw.trim().replace(EXTENSION, "");
  let s = text.replace(/[^\d+]/g, "");
  const plus = s.startsWith("+");
  s = (plus ? "+" : "") + s.replace(/\+/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  let digits = s.replace(/\D/g, "");
  if (!s.startsWith("+")) {
    if (!hasBareItalianPrefix(text, digits) && (digits.startsWith("3") || digits.startsWith("0"))) {
      digits = "39" + digits;
    }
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
 * by the same rule as `toWhatsAppNumber`. Foreign numbers keep their country code.
 */
export function nationalDigits(raw: string): string {
  const s = raw.trim().replace(EXTENSION, "");
  let d = phoneDigits(s);
  if (s.startsWith("+") || s.startsWith("00")) {
    if (s.startsWith("00")) d = d.slice(2);
    return d.startsWith("39") ? d.slice(2) : d;
  }
  return hasBareItalianPrefix(s, d) ? d.slice(2) : d;
}

export function buildWhatsAppUrl(phone: string | null, text: string): string | null {
  const n = toWhatsAppNumber(phone);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null;
}
