"use client";

import { FileText, RotateCcw } from "lucide-react";
import { useMemo, useRef, useState, useTransition } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { saveConditionsAction } from "@/app/(app)/impostazioni/actions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { WORKSPACES, type Workspace } from "@/domain/catalog";
import {
  CONDITION_KEYS,
  CONDITION_VARS,
  CONDITIONS_MAX,
  DAYS_LIMITS,
  daysField,
  placeholderError,
} from "@/domain/settings-validation";
import { cn } from "@/lib/utils";
import { insertPlaceholder, PlaceholderChips, PlaceholderWarning } from "./placeholders";
import { SaveBar } from "./save-bar";
import { SettingsCard } from "./section";

export type ConditionsValues = { rd: string; re: string; custodyDays: number; workCopyDays: number };
type Form = { rd: string; re: string; custodyDays: string; workCopyDays: string };

const PREVIEW_URL = "/impostazioni/condizioni/anteprima";
const WS: Workspace[] = ["rd", "re"];
// "always": engines disagree on grouping four digits in it-IT, so server and browser would differ
const nf = new Intl.NumberFormat("it-IT", { useGrouping: "always" });
const toForm = (v: ConditionsValues): Form => ({ ...v, custodyDays: String(v.custodyDays), workCopyDays: String(v.workCopyDays) });

/** Settings → Condizioni: RD/RE texts printed on the receipt, durations, PDF preview of the unsaved text. */
export function ConditionsEditor({ initial, defaults }: { initial: ConditionsValues; defaults: { rd: string; re: string } }) {
  const [saved, setSaved] = useState(() => toForm(initial));
  const [form, setForm] = useState(saved);
  const [errors, setErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [pending, start] = useTransition();
  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(saved), [form, saved]);
  const refs = { rd: useRef<HTMLTextAreaElement>(null), re: useRef<HTMLTextAreaElement>(null) };
  const previewForm = useRef<HTMLFormElement>(null);
  const [previewWs, setPreviewWs] = useState<Workspace>("rd");

  const set = (k: keyof Form, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };

  function validate(): ConditionsValues | null {
    const next: Partial<Record<keyof Form, string>> = {};
    for (const ws of WS) {
      const msg = form[ws].length > CONDITIONS_MAX ? `Testo troppo lungo (massimo ${nf.format(CONDITIONS_MAX)} caratteri)` : placeholderError(form[ws], CONDITION_KEYS);
      if (msg) next[ws] = msg;
    }
    const days = { custodyDays: 0, workCopyDays: 0 };
    for (const k of ["custodyDays", "workCopyDays"] as const) {
      const r = daysField(k).safeParse(form[k].trim() === "" ? NaN : Number(form[k]));
      if (r.success) days[k] = r.data;
      else next[k] = r.error.issues[0].message;
    }
    setErrors(next);
    return Object.keys(next).length ? null : { rd: form.rd, re: form.re, ...days };
  }

  function onSave() {
    const v = validate();
    if (!v) {
      toast.error("Controlla i campi evidenziati");
      return;
    }
    start(async () => {
      const r = await saveConditionsAction({ conditions: { rd: v.rd, re: v.re }, custodyDays: v.custodyDays, workCopyDays: v.workCopyDays });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      const f = toForm(v);
      setSaved(f);
      setForm(f);
      toast.success("Condizioni salvate");
    });
  }

  function preview(ws: Workspace) {
    const v = validate();
    if (!v) {
      toast.error("Correggi i campi evidenziati per vedere l'anteprima");
      return;
    }
    // hidden inputs updated synchronously, then submitted inside the click (no popup blocking)
    flushSync(() => setPreviewWs(ws));
    previewForm.current?.requestSubmit();
  }

  return (
    <div className="space-y-6">
      <SettingsCard
        id="condizioni-durate"
        title="Durate"
        description={
          <>
            Usate nel testo come <code className="font-mono text-xs">{"{{custodyDays}}"}</code> e{" "}
            <code className="font-mono text-xs">{"{{workCopyDays}}"}</code>.
          </>
        }
      >
        <div className="grid gap-5 sm:grid-cols-2">
          {CONDITION_VARS.map((v) => (
            <Field key={v.key} data-invalid={!!errors[v.key]}>
              <FieldLabel htmlFor={`cond-${v.key}`}>{v.label}</FieldLabel>
              <Input
                id={`cond-${v.key}`}
                className="h-11 md:h-9"
                type="number"
                inputMode="numeric"
                min={DAYS_LIMITS[v.key].min}
                max={DAYS_LIMITS[v.key].max}
                value={form[v.key]}
                aria-invalid={!!errors[v.key]}
                onChange={(e) => set(v.key, e.target.value)}
              />
              {errors[v.key] ? (
                <FieldError>{errors[v.key]}</FieldError>
              ) : (
                <FieldDescription>
                  {v.key === "custodyDays" ? "Entro quanti giorni il cliente deve ritirare" : "Dopo quanti giorni dalla riconsegna si cancella la copia (RD)"}
                </FieldDescription>
              )}
            </Field>
          ))}
        </div>
      </SettingsCard>

      {WS.map((ws) => {
        const label = WORKSPACES[ws].label;
        const len = form[ws].length;
        return (
          <SettingsCard
            key={ws}
            id={`condizioni-${ws}`}
            title={label}
            description="Stampate sulla ricevuta di presa in carico di questo workspace."
          >
            <div className="space-y-3">
              <Label htmlFor={`cond-${ws}`} className="sr-only">
                Condizioni {label}
              </Label>
              <Textarea
                id={`cond-${ws}`}
                ref={refs[ws]}
                value={form[ws]}
                aria-invalid={!!errors[ws]}
                onChange={(e) => set(ws, e.target.value)}
                className="max-h-[60svh] min-h-64 overflow-y-auto leading-relaxed"
                spellCheck
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span data-testid="char-count" className={cn("text-muted-foreground tabular-nums", len > CONDITIONS_MAX && "text-destructive")}>
                  {nf.format(len)} / {nf.format(CONDITIONS_MAX)} caratteri
                </span>
                {form[ws] !== saved[ws] && <span className="text-brand">Modificato</span>}
              </div>
              {errors[ws] && !placeholderError(form[ws], CONDITION_KEYS) && <FieldError>{errors[ws]}</FieldError>}
              <PlaceholderWarning text={form[ws]} allowed={CONDITION_KEYS} />
              <PlaceholderChips
                vars={CONDITION_VARS}
                onInsert={(k) => insertPlaceholder(refs[ws].current, form[ws], k, (v) => set(ws, v))}
              />
              <div className="flex flex-wrap gap-2 pt-1">
                <Button type="button" variant="outline" className="h-11 md:h-8" onClick={() => preview(ws)}>
                  <FileText aria-hidden />
                  Anteprima PDF
                </Button>
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button type="button" variant="ghost" className="h-11 md:h-8" disabled={form[ws] === defaults[ws]}>
                      <RotateCcw aria-hidden />
                      Ripristina bozza predefinita
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogHeader>
                      <AlertDialogTitle>Ripristinare la bozza predefinita?</AlertDialogTitle>
                      <AlertDialogDescription>
                        Il testo {label} torna alla bozza iniziale (da far verificare a un legale). Diventa definitivo solo quando premi
                        «Salva».
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel className="h-11 md:h-8">Annulla</AlertDialogCancel>
                      <AlertDialogAction className="h-11 md:h-8" onClick={() => set(ws, defaults[ws])}>
                        Ripristina
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </div>
            </div>
          </SettingsCard>
        );
      })}

      {/* POST (not a URL): the text can be long and must not end up in logs or history */}
      <form
        ref={previewForm}
        method="post"
        encType="multipart/form-data" // no percent-encoding: keeps the body under the route's 64 KB cap
        action={PREVIEW_URL}
        target="_blank"
        hidden
      >
        <input type="hidden" name="workspace" value={previewWs} readOnly />
        <input type="hidden" name="text" value={form[previewWs]} readOnly />
        <input type="hidden" name="custodyDays" value={form.custodyDays} readOnly />
        <input type="hidden" name="workCopyDays" value={form.workCopyDays} readOnly />
      </form>

      <SaveBar dirty={dirty} pending={pending} onSave={onSave} onReset={() => {
          setForm(saved);
          setErrors({});
        }}
      />
    </div>
  );
}
