/** Normalizes a phone number to WhatsApp digits (no +), or null if invalid. */
export function toWhatsAppNumber(raw: string | null): string | null {
  if (!raw) return null;
  let s = raw.trim().replace(/[^\d+]/g, "");
  const plus = s.startsWith("+");
  s = (plus ? "+" : "") + s.replace(/\+/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  let digits = s.replace(/\D/g, "");
  if (!s.startsWith("+") && (digits.startsWith("3") || digits.startsWith("0"))) {
    digits = "39" + digits;
  }
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

export function buildWhatsAppUrl(phone: string | null, text: string): string | null {
  const n = toWhatsAppNumber(phone);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null;
}
