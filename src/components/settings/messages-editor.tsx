"use client";

import { Mail, MailX, MessageCircle, RotateCcw } from "lucide-react";
import { useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { saveMessagesAction } from "@/app/(app)/impostazioni/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { SHIPPING_TEMPLATE_KEYS, SHIPPING_TEMPLATE_LABELS, type Settings, type ShippingTemplateKey } from "@/domain/defaults";
import { MESSAGE_KEYS, MESSAGE_VARS, placeholderError } from "@/domain/settings-validation";
import { STATUSES, type Status } from "@/domain/status";
import { renderTemplate } from "@/domain/templates";
import { cn } from "@/lib/utils";
import { insertPlaceholder, PlaceholderChips, PlaceholderWarning } from "./placeholders";
import { SaveBar } from "./save-bar";

export type MessagesValues = {
  templates: Settings["templates"];
  quoteTemplate: Settings["quoteTemplate"];
  shippingTemplates: Settings["shippingTemplates"];
};
type ShipItem = `ship:${ShippingTemplateKey}`;
type ItemKey = Status | "quote" | ShipItem;
type FieldKey = "subject" | "body" | "whatsapp";

const QUOTE_LABEL = "Email del preventivo";
const ITEMS: { key: ItemKey; label: string }[] = [
  ...STATUSES.map((s) => ({ key: s.key as ItemKey, label: s.label as string })),
  { key: "quote", label: QUOTE_LABEL },
  ...SHIPPING_TEMPLATE_KEYS.map((k) => ({ key: `ship:${k}` as ItemKey, label: SHIPPING_TEMPLATE_LABELS[k] })),
];
const shipKey = (k: ItemKey): ShippingTemplateKey | null => (k.startsWith("ship:") ? (k.slice(5) as ShippingTemplateKey) : null);
const statusKey = (k: ItemKey): Status | null => (k === "quote" || shipKey(k) ? null : (k as Status));
/** The first shipping item opens its own group in the list. */
const FIRST_SHIP: ItemKey = `ship:${SHIPPING_TEMPLATE_KEYS[0]}`;
const SHIP_TEXT: Record<ShippingTemplateKey, string> = {
  ritiro_prenotato: "Inviata all'acquisto del ritiro, se «Invia email al cliente» è acceso.",
  etichetta: "Parte quando l'etichetta del ritiro è pronta e la deve stampare il cliente: il PDF è allegato.",
  in_viaggio: "Parte al primo numero di tracking della spedizione al cliente.",
};
const FIELD_LABEL: Record<FieldKey, string> = { subject: "Oggetto", body: "Corpo dell'email", whatsapp: "Testo WhatsApp" };
const labelOf = (k: ItemKey) => ITEMS.find((i) => i.key === k)!.label;
const fullLabelOf = (k: ItemKey) => (shipKey(k) ? `Spedizione: ${labelOf(k)}` : labelOf(k));

/** Fields of an item, as plain strings (quote and label emails have no WhatsApp text; only statuses a switch). */
function fieldsOf(v: MessagesValues, k: ItemKey): Partial<Record<FieldKey, string>> {
  if (k === "quote") return { subject: v.quoteTemplate.subject, body: v.quoteTemplate.body };
  const ship = shipKey(k);
  if (ship) {
    const s = v.shippingTemplates[ship];
    return { subject: s.subject, body: s.body, ...(s.whatsapp !== undefined ? { whatsapp: s.whatsapp } : {}) };
  }
  const t = v.templates[k as Status];
  return { subject: t.subject, body: t.body, whatsapp: t.whatsapp };
}

/** First problem of the whole form: [item, Italian message], or null. */
function firstProblem(v: MessagesValues): [ItemKey, string] | null {
  for (const { key } of ITEMS) {
    const label = fullLabelOf(key);
    for (const [f, text] of Object.entries(fieldsOf(v, key)) as [FieldKey, string][]) {
      if (placeholderError(text, MESSAGE_KEYS)) return [key, `Ci sono variabili sconosciute in «${label}»: correggile prima di salvare`];
      if (text.trim() === "") return [key, `${FIELD_LABEL[f]} vuoto in «${label}»`];
    }
  }
  return null;
}

/** Settings → Messaggi: per status email switch, subject, body, WhatsApp; the quote and shipping emails; live preview. */
export function MessagesEditor({
  initial,
  defaults,
  example,
}: {
  initial: MessagesValues;
  defaults: MessagesValues;
  /** Example values for the preview (company name and link base come from the server). */
  example: { azienda: string; baseUrl: string };
}) {
  const [saved, setSaved] = useState(initial);
  const [values, setValues] = useState(initial);
  const [item, setItem] = useState<ItemKey>("preso_in_carico");
  const [focused, setFocused] = useState<FieldKey>("body");
  const [pending, start] = useTransition();
  const refs = {
    subject: useRef<HTMLInputElement>(null),
    body: useRef<HTMLTextAreaElement>(null),
    whatsapp: useRef<HTMLTextAreaElement>(null),
  };
  const dirty = useMemo(() => JSON.stringify(values) !== JSON.stringify(saved), [values, saved]);
  const switchChanged = (k: ItemKey) => {
    const s = statusKey(k);
    return !!s && values.templates[s].emailEnabled !== saved.templates[s].emailEnabled;
  };
  const changed = (k: ItemKey) => JSON.stringify(fieldsOf(values, k)) !== JSON.stringify(fieldsOf(saved, k)) || switchChanged(k);

  const isQuote = item === "quote";
  const ship = shipKey(item);
  const status = statusKey(item);
  const fields = fieldsOf(values, item);
  const tpl = status ? values.templates[status] : null;

  function setField(f: FieldKey, text: string) {
    setValues((v) => {
      if (isQuote) return { ...v, quoteTemplate: { ...v.quoteTemplate, [f]: text } };
      if (ship) return { ...v, shippingTemplates: { ...v.shippingTemplates, [ship]: { ...v.shippingTemplates[ship], [f]: text } } };
      return { ...v, templates: { ...v.templates, [status!]: { ...v.templates[status!], [f]: text } } };
    });
  }
  function setEmail(on: boolean) {
    if (!status) return;
    setValues((v) => ({ ...v, templates: { ...v.templates, [status]: { ...v.templates[status], emailEnabled: on } } }));
  }
  function restoreDefault() {
    setValues((v) => {
      if (isQuote) return { ...v, quoteTemplate: defaults.quoteTemplate };
      if (ship) return { ...v, shippingTemplates: { ...v.shippingTemplates, [ship]: defaults.shippingTemplates[ship] } };
      return { ...v, templates: { ...v.templates, [status!]: defaults.templates[status!] } };
    });
  }

  function onSave() {
    const problem = firstProblem(values);
    if (problem) {
      setItem(problem[0]);
      toast.error(problem[1]);
      return;
    }
    const v = values;
    start(async () => {
      const r = await saveMessagesAction(v);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setSaved(v);
      toast.success("Messaggi salvati");
    });
  }

  const vars: Record<string, string> = {
    cliente: "Mario Rossi",
    codice: "RD-2026-0042",
    dispositivo: "HDD WD Blue",
    link: `${example.baseUrl}/s/esempio`,
    azienda: example.azienda,
    importo: "250,00 €",
    spedizione: ", di cui spedizione 18,00 €",
    stato: status ? labelOf(status) : labelOf("preventivo_inviato"),
    preventivo: "Recupero completo dei dati e copia su disco esterno",
    corriere: "GLS",
    data_ritiro: "mercoledì 9 dicembre",
    fascia: "in mattinata",
    tracking: "GL123456789",
    link_tracking: `${example.baseUrl}/s/esempio`,
  };
  const isDefault = JSON.stringify(fields) === JSON.stringify(fieldsOf(defaults, item)) &&
    (!status || values.templates[status].emailEnabled === defaults.templates[status].emailEnabled);

  return (
    <div className="space-y-6">
      <div className="grid gap-5 lg:grid-cols-[12rem_minmax(0,1fr)]">
        {/* item picker: select on phones/tablets, list on large screens */}
        <div className="lg:hidden">
          <Label htmlFor="message-pick" className="mb-1.5 block">
            Messaggio
          </Label>
          <Select value={item} onValueChange={(v) => setItem(v as ItemKey)}>
            <SelectTrigger id="message-pick" className="h-11! w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ITEMS.map((i) => (
                <SelectItem key={i.key} value={i.key}>
                  {fullLabelOf(i.key)}
                  {changed(i.key) ? " •" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <nav aria-label="Messaggi" className="hidden lg:block">
          <ul className="space-y-0.5">
            {ITEMS.map((i) => {
              const s = statusKey(i.key);
              const off = !!s && !values.templates[s].emailEnabled;
              return (
                <li key={i.key}>
                  {(i.key === "quote" || i.key === FIRST_SHIP) && <div className="my-2 border-t" aria-hidden />}
                  {i.key === FIRST_SHIP && <p className="px-3 pb-1 text-xs font-medium text-muted-foreground">Spedizioni</p>}
                  <Button
                    type="button"
                    variant="ghost"
                    aria-current={item === i.key ? "true" : undefined}
                    onClick={() => setItem(i.key)}
                    className={cn(
                      "h-9 w-full justify-start gap-2 font-normal text-muted-foreground",
                      item === i.key && "bg-muted font-medium text-foreground",
                    )}
                  >
                    {i.label}
                    <span className="ml-auto flex items-center gap-1.5" aria-hidden>
                      {off && <MailX className="size-3.5 opacity-60" />}
                      {changed(i.key) && <span className="size-1.5 rounded-full bg-brand" />}
                    </span>
                  </Button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="min-w-0 space-y-6">
          <section aria-label="Modifica messaggio">
            <Card>
              <CardContent className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold">{fullLabelOf(item)}</h2>
                    <p className="text-sm text-muted-foreground">
                      {isQuote
                        ? "Inviata con «Invia preventivo»: contiene importo, descrizione e il link per approvare."
                        : ship
                          ? SHIP_TEXT[ship]
                          : "Inviato al cliente quando la pratica passa a questo stato."}
                    </p>
                  </div>
                  <Button type="button" variant="ghost" className="h-11 md:h-8" disabled={isDefault} onClick={restoreDefault}>
                    <RotateCcw aria-hidden />
                    Ripristina testo predefinito
                  </Button>
                </div>

                {tpl && (
                  <Label htmlFor="message-email-on" className="flex min-h-11 items-center gap-3 font-normal md:min-h-8">
                    <Switch id="message-email-on" checked={tpl.emailEnabled} onCheckedChange={setEmail} />
                    <span>
                      Invia email al cliente
                      <span className="block text-sm text-muted-foreground">
                        {tpl.emailEnabled
                          ? "Proposta a ogni cambio di stato; l'operatore può non inviarla."
                          : "Spenta: per questo stato non parte nessuna email."}
                      </span>
                    </span>
                  </Label>
                )}

                {(["subject", "body", "whatsapp"] as const).map((f) =>
                  fields[f] === undefined ? null : (
                    <Field key={f}>
                      <FieldLabel htmlFor={`message-${f}`}>
                        {f === "whatsapp" ? <MessageCircle className="size-4" aria-hidden /> : f === "subject" ? <Mail className="size-4" aria-hidden /> : null}
                        {FIELD_LABEL[f]}
                      </FieldLabel>
                      {f === "subject" ? (
                        <Input
                          id="message-subject"
                          ref={refs.subject}
                          className="h-11 md:h-9"
                          value={fields.subject}
                          onFocus={() => setFocused("subject")}
                          onChange={(e) => setField("subject", e.target.value)}
                        />
                      ) : (
                        <Textarea
                          id={`message-${f}`}
                          ref={refs[f]}
                          value={fields[f]}
                          onFocus={() => setFocused(f)}
                          onChange={(e) => setField(f, e.target.value)}
                          className={cn("max-h-[50svh] overflow-y-auto leading-relaxed", f === "body" ? "min-h-48" : "min-h-24")}
                        />
                      )}
                      {f === "whatsapp" && <FieldDescription>Precompilato in «Avvisa su WhatsApp»; l&apos;operatore lo invia dal suo telefono.</FieldDescription>}
                      <PlaceholderWarning text={fields[f] ?? ""} allowed={MESSAGE_KEYS} />
                    </Field>
                  ),
                )}

                <PlaceholderChips
                  vars={MESSAGE_VARS}
                  target={FIELD_LABEL[fields[focused] === undefined ? "body" : focused]}
                  onInsert={(k) => {
                    const f = fields[focused] === undefined ? "body" : focused;
                    insertPlaceholder(refs[f].current, fields[f] ?? "", k, (v) => setField(f, v));
                  }}
                />
              </CardContent>
            </Card>
          </section>

          <section aria-labelledby="message-preview-title" className="space-y-3">
            <h2 id="message-preview-title" className="text-sm font-semibold">
              Anteprima
              <span className="ml-2 font-normal text-muted-foreground">con valori di esempio</span>
            </h2>
            <div className="overflow-hidden rounded-xl border bg-card">
              <div className="border-b bg-muted/40 px-4 py-2.5 text-sm">
                <span className="text-muted-foreground">Oggetto: </span>
                <span className="font-medium break-words">{renderTemplate(fields.subject ?? "", vars)}</span>
              </div>
              <p className="px-4 py-3 text-sm leading-relaxed break-words whitespace-pre-wrap">{renderTemplate(fields.body ?? "", vars)}</p>
            </div>
            {fields.whatsapp !== undefined && (
              <div className="rounded-xl bg-emerald-50 p-3 dark:bg-emerald-950/40">
                <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
                  <MessageCircle className="size-3.5" aria-hidden />
                  WhatsApp
                </p>
                <p className="max-w-[34rem] rounded-lg rounded-tl-none bg-background px-3 py-2 text-sm leading-relaxed break-words whitespace-pre-wrap shadow-xs">
                  {renderTemplate(fields.whatsapp, vars)}
                </p>
              </div>
            )}
          </section>
        </div>
      </div>

      <SaveBar dirty={dirty} pending={pending} onSave={onSave} onReset={() => setValues(saved)} />
    </div>
  );
}
