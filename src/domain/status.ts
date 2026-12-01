export const STATUSES = [
  { key: "preso_in_carico", label: "Preso in carico" },
  { key: "in_diagnosi", label: "In diagnosi" },
  { key: "preventivo_inviato", label: "Preventivo inviato" },
  { key: "approvato", label: "Approvato" },
  { key: "rifiutato", label: "Rifiutato" },
  { key: "in_lavorazione", label: "In lavorazione" },
  { key: "pronto", label: "Pronto" },
  { key: "riconsegnato", label: "Riconsegnato" },
  { key: "annullato", label: "Annullato" },
] as const;

export type Status = (typeof STATUSES)[number]["key"];

export const STATUS_LABELS = Object.fromEntries(
  STATUSES.map((s) => [s.key, s.label]),
) as Record<Status, string>;

const NEXT: Record<Status, Status | null> = {
  preso_in_carico: "in_diagnosi",
  in_diagnosi: "preventivo_inviato",
  preventivo_inviato: "approvato",
  approvato: "in_lavorazione",
  rifiutato: "pronto",
  in_lavorazione: "pronto",
  pronto: "riconsegnato",
  riconsegnato: null,
  annullato: null,
};

/** Suggested next status in the normal flow, or null when terminal. */
export function suggestedNext(s: Status): Status | null {
  return NEXT[s];
}

export function isTerminal(s: Status): boolean {
  return s === "riconsegnato" || s === "annullato";
}
