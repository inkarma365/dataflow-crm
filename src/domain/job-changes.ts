import { INTAKE_MODE_OPTIONS, URGENCY_OPTIONS } from "@/domain/intake";

/** The editable (non-device) job fields compared by describeJobChanges. */
export type EditableJobFields = {
  urgency: string;
  intakeMode: string;
  tracking: string | null;
  symptoms: string[];
  description: string;
  accessories: string | null;
  visualCondition: string | null;
  priorityData: string | null;
  destinationMedia: string | null;
  linkedJobId: string | null;
};

const label = (opts: { key: string; label: string }[], k: string) => opts.find((o) => o.key === k)?.label ?? k;
const shown = (v: string | null | undefined) => (v && v.trim() ? v : "—");

/** Free-text fields: only "Aggiornati: …" (their content can be long). */
const TEXTS: [keyof EditableJobFields, string][] = [
  ["description", "descrizione"],
  ["accessories", "accessori"],
  ["visualCondition", "condizioni visive"],
  ["priorityData", "dati prioritari"],
  ["destinationMedia", "supporto di destinazione"],
];

/**
 * Timeline lines for a job edit, in Italian: "Urgenza: Standard → Emergenza", "Ingresso: Banco →
 * Corriere", "Tracking: — → BRT123", "Sintomi: — → Ticchetta", "Pratica collegata: — → RE-2026-0001",
 * then "Aggiornati: descrizione, accessori" for edited free texts. Empty when nothing changed.
 * `codeOf` turns a linked job id into its code.
 */
export function describeJobChanges(
  prev: EditableJobFields,
  next: EditableJobFields,
  codeOf: (id: string) => string = (id) => id,
): string[] {
  const out: string[] = [];
  if (prev.urgency !== next.urgency) out.push(`Urgenza: ${label(URGENCY_OPTIONS, prev.urgency)} → ${label(URGENCY_OPTIONS, next.urgency)}`);
  if (prev.intakeMode !== next.intakeMode) {
    out.push(`Ingresso: ${label(INTAKE_MODE_OPTIONS, prev.intakeMode)} → ${label(INTAKE_MODE_OPTIONS, next.intakeMode)}`);
  }
  if ((prev.tracking ?? null) !== (next.tracking ?? null)) out.push(`Tracking: ${shown(prev.tracking)} → ${shown(next.tracking)}`);
  const a = prev.symptoms.join(", ");
  const b = next.symptoms.join(", ");
  if (a !== b) out.push(`Sintomi: ${shown(a)} → ${shown(b)}`);
  if ((prev.linkedJobId ?? null) !== (next.linkedJobId ?? null)) {
    const code = (id: string | null) => (id ? codeOf(id) : null);
    out.push(`Pratica collegata: ${shown(code(prev.linkedJobId))} → ${shown(code(next.linkedJobId))}`);
  }
  const texts = TEXTS.filter(([k]) => (prev[k] ?? null) !== (next[k] ?? null)).map(([, l]) => l);
  if (texts.length) out.push(`Aggiornati: ${texts.join(", ")}`);
  return out;
}
