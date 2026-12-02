/** Pure helpers shared by the receipt / label PDFs, their routes and the job page. */

export const RECEIPT_COPIES = ["entrambe", "cliente", "laboratorio"] as const;
export type ReceiptCopies = (typeof RECEIPT_COPIES)[number];

export const COPIES_LABELS: Record<ReceiptCopies, string> = {
  entrambe: "Entrambe",
  cliente: "Cliente",
  laboratorio: "Laboratorio",
};

/** `?copie=` value; anything unknown or missing → "entrambe". */
export function parseCopies(v: string | null | undefined): ReceiptCopies {
  return (RECEIPT_COPIES as readonly string[]).includes(v ?? "") ? (v as ReceiptCopies) : "entrambe";
}

/** Why "Invia ricevuta via email" is disabled / refused. */
export const NO_EMAIL = "Il cliente non ha un'email";

export const receiptFilename = (code: string) => `${code}-ricevuta.pdf`;
export const labelsFilename = (code: string) => `${code}-etichette.pdf`;

export const receiptPath = (jobId: string, copies: ReceiptCopies = "entrambe") =>
  `/api/jobs/${encodeURIComponent(jobId)}/receipt${copies === "entrambe" ? "" : `?copie=${copies}`}`;
export const labelsPath = (jobId: string) => `/api/jobs/${encodeURIComponent(jobId)}/labels`;

const PARTICLES = new Set(["de", "del", "della", "dei", "degli", "di", "da", "dal", "dalla", "d'", "lo", "la", "le", "van", "von", "mc"]);
export const LABEL_NAME_MAX = 28;

function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`;
}

/**
 * Customer as printed on a device label (no phone, no email): "Mario R." for people (first name +
 * surname initial, "Maria D." for "Maria De Luca"), the company name for companies, truncated.
 */
export function labelCustomerName(c: { kind: string; name: string; companyName: string | null }): string {
  if (c.kind === "azienda" && c.companyName?.trim()) return truncate(c.companyName.trim().replace(/\s+/g, " "), LABEL_NAME_MAX);
  const parts = c.name.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return truncate(parts[0] ?? "", LABEL_NAME_MAX);
  let s = parts.length - 1;
  while (s - 1 > 0 && PARTICLES.has(parts[s - 1].toLowerCase())) s--;
  return truncate(`${parts[0]} ${parts[s][0].toUpperCase()}.`, LABEL_NAME_MAX);
}
