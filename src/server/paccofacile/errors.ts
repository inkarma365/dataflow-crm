/**
 * Paccofacile errors. `messages` in the envelope comes in four observed shapes
 * (risposte-verificate.md §1): a string, an array of codes, an object of Laravel messages per
 * section, or `{errors: {...}}`. `flattenMessages` turns any of them into a flat list.
 */
export type PaccofacileErrorKind = "validazione" | "credenziali" | "credito" | "rete" | "server";

export class PaccofacileError extends Error {
  readonly kind: PaccofacileErrorKind;
  readonly messages: string[];
  readonly httpStatus: number | null;
  readonly code: number | null;

  constructor(kind: PaccofacileErrorKind, messages: string[], opts: { httpStatus?: number | null; code?: number | null; message?: string } = {}) {
    super(opts.message ?? `Paccofacile ${kind}${messages.length ? `: ${messages.join("; ")}` : ""}`);
    this.name = "PaccofacileError";
    this.kind = kind;
    this.messages = messages;
    this.httpStatus = opts.httpStatus ?? null;
    this.code = opts.code ?? null;
  }
}

/**
 * Any `messages` shape → flat list of strings. A key whose value is an empty array is itself the
 * message (`{"PACKAGE_CONTENT_TYPE_NOT_FOUND": []}`); "Success" is dropped.
 */
export function flattenMessages(m: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (v === null || v === undefined) return;
    if (typeof v === "string") {
      const t = v.trim();
      if (t && t.toLowerCase() !== "success") out.push(t);
    } else if (typeof v === "number" || typeof v === "boolean") {
      out.push(String(v));
    } else if (Array.isArray(v)) {
      v.forEach(walk);
    } else if (typeof v === "object") {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (Array.isArray(x) && x.length === 0) out.push(k);
        else walk(x);
      }
    }
  };
  walk(m);
  return out;
}

const CREDIT_HINT = /credit|credito|saldo|balance|insufficien|fund/i;

/**
 * Error kind from the HTTP status and the flattened messages.
 * - 401/403, or 500 with no message on a call without parameters (account, credit, carriers: keys of
 *   the wrong environment, risposte-verificate.md §2) → credenziali;
 * - a message about credit on a 4xx or an HTTP 200 refusal (TODO(task0): verificare l'errore reale
 *   di `buy` senza credito) → credito. Never on 5xx: a server error is not a definite refusal, the
 *   charge may have happened, so it stays `server` (uncertain);
 * - other 4xx, or HTTP 200 with `header.status` ≠ SUCCESS → validazione;
 * - 429 and 5xx → server.
 */
export function classify(httpStatus: number, messages: string[], opts: { credentialsProbe?: boolean } = {}): PaccofacileErrorKind {
  if (httpStatus === 401 || httpStatus === 403) return "credenziali";
  if (httpStatus < 500 && messages.some((m) => CREDIT_HINT.test(m))) return "credito";
  if (httpStatus >= 500 && messages.length === 0 && opts.credentialsProbe) return "credenziali";
  if (httpStatus === 429 || httpStatus >= 500) return "server";
  return "validazione";
}

const SECTIONS: Record<string, string> = { pickup: "mittente", destination: "destinatario", triangulation: "triangolazione" };
const FIELDS: Record<string, string> = {
  header_name: "nome",
  address: "indirizzo",
  building_number: "civico",
  km_number: "chilometro",
  phone: "telefono",
  email: "email",
  postal_code: "CAP",
  city: "città",
  StateOrProvinceCode: "provincia",
  iso_code: "nazione",
  note: "note",
};

/** "The pickup.phone field is required." → "telefono del mittente"; unknown messages unchanged. */
export function describeField(message: string): string {
  const m = /\b(pickup|destination|triangulation)\.(\w+)/.exec(message);
  if (!m) return message;
  const field = FIELDS[m[2]] ?? m[2];
  return `${field} del ${SECTIONS[m[1]]}`;
}

/** Italian text for the operator (UX §12.5). Server actions turn it into a UserError. */
export function paccofacileUserMessage(e: PaccofacileError): string {
  switch (e.kind) {
    case "rete":
    case "server":
      return "Paccofacile non risponde. Riprova tra poco.";
    case "credenziali":
      return "Le credenziali Paccofacile non funzionano in questo ambiente (Prova o Reale). Controlla Impostazioni › Spedizioni.";
    case "credito":
      return "Credito Paccofacile insufficiente. Ricarica il conto e riprova.";
    case "validazione": {
      const fields = [...new Set(e.messages.map(describeField))];
      return fields.length ? `Paccofacile chiede altri dati. ${fields.join(", ")}.` : "Paccofacile ha rifiutato la richiesta.";
    }
  }
}
