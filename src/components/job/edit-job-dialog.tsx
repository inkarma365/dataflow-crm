"use client";

import { Eye, EyeOff, Loader2, Pencil, RefreshCw, Store, Truck, Unlink } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type CSSProperties } from "react";
import { toast } from "sonner";
import { editJobAction } from "@/app/(app)/pratiche/[id]/edit-actions";
import { SymptomChips } from "@/components/intake/symptom-chips";
import { WS_DOT } from "@/components/shell/nav-items";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { WORKSPACES, type Workspace } from "@/domain/catalog";
import { INTAKE_MODE_OPTIONS, URGENCY_OPTIONS } from "@/domain/intake";
import { STATUS_LABELS } from "@/domain/status";
import { cn, HIT_44 } from "@/lib/utils";
import type { EditableJob, JobEditPatch, LinkCandidate } from "@/server/job-edit";

export type { EditableJob };

type Form = Omit<
  EditableJob,
  "id" | "workspace" | "updatedAt" | "hasSecret" | "accessories" | "visualCondition" | "tracking" | "priorityData" | "destinationMedia"
> & {
  accessories: string;
  visualCondition: string;
  tracking: string;
  priorityData: string;
  destinationMedia: string;
};

const NONE = "nessuna";

const toForm = (j: EditableJob): Form => ({
  urgency: j.urgency,
  symptoms: j.symptoms,
  description: j.description,
  accessories: j.accessories ?? "",
  visualCondition: j.visualCondition ?? "",
  intakeMode: j.intakeMode,
  tracking: j.tracking ?? "",
  priorityData: j.priorityData ?? "",
  destinationMedia: j.destinationMedia ?? "",
  linkedJobId: j.linkedJobId,
});

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * After a stale save: the fields the user changed (form ≠ the data it started from) keep the
 * user's value, every other field takes the current value.
 */
function mergeEdits(form: Form, started: EditableJob, current: EditableJob): Form {
  const before = toForm(started);
  const now = toForm(current);
  const out = { ...now } as Record<keyof Form, unknown>;
  for (const k of Object.keys(now) as (keyof Form)[]) if (!same(form[k], before[k])) out[k] = form[k];
  return out as Form;
}

/** Same masking as the intake: a text field (never offered to the browser password manager). */
function maskStyle(): CSSProperties {
  return typeof CSS !== "undefined" && CSS.supports("-webkit-text-security", "disc")
    ? ({ WebkitTextSecurity: "disc" } as CSSProperties)
    : { color: "transparent", caretColor: "var(--foreground)", textShadow: "0 0 0.55em var(--foreground)" };
}

const URGENCY_ON: Record<string, string> = {
  standard: "data-[state=on]:bg-muted",
  priorita: "data-[state=on]:bg-amber-500/15 data-[state=on]:text-amber-800 dark:data-[state=on]:text-amber-300",
  emergenza: "data-[state=on]:bg-destructive/15 data-[state=on]:text-destructive",
};

/**
 * "Modifica pratica": urgency, symptoms, description, accessories, visual condition, intake mode
 * and tracking, RD priority data, destination media and password (write-only), and the linked job
 * (same customer, other workspace). Device identity is not edited here. The form is filled from
 * the page data when the dialog opens; if someone else saved meanwhile, "Aggiorna e riprova" loads
 * the current data, keeps the user's own changes and saves again. Not rendered on closed jobs.
 */
export function EditJobDialog({ job, deviceType, candidates }: { job: EditableJob; deviceType: string | null; candidates: LinkCandidate[] }) {
  const [open, setOpen] = useState(false);
  const [gen, setGen] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) setGen((g) => g + 1);
        setOpen(o);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" className="h-11 md:h-8">
          <Pencil aria-hidden />
          Modifica pratica
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <JobForm key={gen} job={job} deviceType={deviceType} candidates={candidates} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function JobForm({
  job,
  deviceType,
  candidates,
  onDone,
}: {
  job: EditableJob;
  deviceType: string | null;
  candidates: LinkCandidate[];
  onDone: () => void;
}) {
  const router = useRouter();
  // the data the form is based on (captured at opening: a background refresh must not make a stale
  // form look fresh); replaced by the current data on "Aggiorna e riprova"
  const [base, setBase] = useState<EditableJob>(job);
  const [f, setF] = useState<Form>(() => toForm(job));
  const [error, setError] = useState<string | null>(null);
  // newer data returned by a stale save
  const [fresh, setFresh] = useState<EditableJob | null>(null);
  const [secret, setSecret] = useState("");
  const [removeSecret, setRemoveSecret] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [pending, start] = useTransition();
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));
  const rd = job.workspace === "rd";
  const otherWs: Workspace = rd ? "re" : "rd";

  function patchOf(form: Form): JobEditPatch {
    return {
      urgency: form.urgency,
      symptoms: form.symptoms,
      description: form.description,
      accessories: form.accessories,
      visualCondition: form.visualCondition,
      intakeMode: form.intakeMode,
      tracking: form.intakeMode === "corriere" ? form.tracking : "", // no tracking for counter intake
      ...(rd ? { priorityData: form.priorityData, destinationMedia: form.destinationMedia } : {}),
      // write-only: sent only when the user typed a new one or asked to remove it
      ...(rd && removeSecret ? { secret: null } : rd && secret.trim() ? { secret } : {}),
      linkedJobId: form.linkedJobId,
    };
  }

  function save(form: Form, seen: number) {
    setError(null);
    setFresh(null);
    start(async () => {
      const r = await editJobAction(job.id, patchOf(form), seen);
      if (!r.ok) {
        setError(r.error);
        if (r.current) setFresh(r.current); // stale: offer "Aggiorna e riprova"
        else router.refresh(); // e.g. closed meanwhile: the page shows the current state
        return;
      }
      toast.success("Pratica aggiornata");
      onDone(); // the action's revalidatePath already refreshes this page
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (f.description.trim().length < 3) {
      setError("Descrivi il problema (almeno 3 caratteri)");
      document.getElementById(id("description"))?.focus();
      return;
    }
    save(f, base.updatedAt);
  }

  function retryWithCurrent() {
    if (!fresh) return;
    const merged = mergeEdits(f, base, fresh);
    setBase(fresh);
    setF(merged);
    if (!fresh.hasSecret) setRemoveSecret(false);
    save(merged, fresh.updatedAt);
  }

  const area = (k: "description" | "accessories" | "visualCondition" | "priorityData", label: string, rows = 2) => (
    <div className="grid gap-2">
      <Label htmlFor={id(k)}>{label}</Label>
      <Textarea id={id(k)} rows={rows} value={f[k]} onChange={(e) => set(k, e.target.value)} disabled={pending} maxLength={5000} />
    </div>
  );

  return (
    <form onSubmit={submit} noValidate className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Modifica pratica</DialogTitle>
        <DialogDescription>Le modifiche vengono annotate nella cronologia. I dispositivi non si cambiano da qui.</DialogDescription>
      </DialogHeader>

      <div className="grid gap-2">
        <Label id={id("urgency-label")}>Urgenza</Label>
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={0}
          value={f.urgency}
          onValueChange={(v) => v && set("urgency", v as Form["urgency"])}
          aria-labelledby={id("urgency-label")}
          className="w-full"
          disabled={pending}
        >
          {URGENCY_OPTIONS.map((o) => (
            <ToggleGroupItem
              key={o.key}
              value={o.key}
              className={cn("h-11 flex-1 text-muted-foreground data-[state=on]:font-semibold md:h-9", URGENCY_ON[o.key], "data-[state=on]:text-foreground")}
            >
              {o.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p className="text-xs text-muted-foreground">Cambiando l&apos;urgenza le regole di assegnazione vengono rivalutate.</p>
      </div>

      {deviceType && (
        <div className="grid gap-2">
          <Label id={id("symptoms-label")}>Sintomi</Label>
          <SymptomChips type={deviceType} value={f.symptoms} onChange={(v) => set("symptoms", v)} labelledBy={id("symptoms-label")} />
        </div>
      )}
      {area("description", "Descrizione del problema", 4)}
      {rd && area("priorityData", "Dati prioritari")}
      {rd && (
        <div className="grid gap-2">
          <Label htmlFor={id("destinationMedia")}>Supporto di destinazione</Label>
          <Input
            id={id("destinationMedia")}
            value={f.destinationMedia}
            onChange={(e) => set("destinationMedia", e.target.value)}
            placeholder="Es. HDD esterno fornito dal cliente"
            className="h-11 md:h-9"
            disabled={pending}
          />
        </div>
      )}
      {rd && (
        <div className="grid gap-2">
          <Label htmlFor={id("secret")}>Nuova password del supporto</Label>
          {/* write-only: the stored value is never shown here; type=text + masking keeps it away
              from the browser password manager (same as the intake) */}
          <InputGroup className="h-11 md:h-9" data-disabled={pending || removeSecret || undefined}>
            <InputGroupInput
              id={id("secret")}
              name="device-lock-note"
              type="text"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              placeholder={base.hasSecret ? "Lascia vuoto per non cambiarla" : "Nessuna password registrata"}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              data-1p-ignore
              data-lpignore="true"
              data-bwignore
              data-form-type="other"
              maxLength={1000}
              disabled={pending || removeSecret}
              style={showSecret || !secret ? undefined : maskStyle()}
              className="h-full font-mono placeholder:font-sans"
            />
            <InputGroupAddon align="inline-end">
              <InputGroupButton
                size="icon-sm"
                aria-label={showSecret ? "Nascondi la password digitata" : "Mostra la password digitata"}
                aria-pressed={showSecret}
                onClick={() => setShowSecret((s) => !s)}
                disabled={pending || removeSecret}
                className={HIT_44}
              >
                {showSecret ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
          <p className="text-xs text-muted-foreground">
            {base.hasSecret
              ? "La password registrata resta cifrata e non viene mostrata. Scrivine una nuova solo per sostituirla."
              : "Conservata cifrata, mai stampata in ricevuta."}
          </p>
          {base.hasSecret && (
            <div className="flex min-h-11 items-center gap-3 md:min-h-0">
              <Checkbox
                id={id("removeSecret")}
                checked={removeSecret}
                onCheckedChange={(v) => {
                  setRemoveSecret(v === true);
                  if (v === true) setSecret("");
                }}
                disabled={pending}
                className="size-5"
              />
              <Label htmlFor={id("removeSecret")} className="cursor-pointer font-normal">
                Rimuovi password
              </Label>
            </div>
          )}
        </div>
      )}
      {area("accessories", "Accessori")}
      {area("visualCondition", "Condizioni visive")}

      <div className="grid gap-2">
        <Label id={id("mode-label")}>Ingresso</Label>
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={0}
          value={f.intakeMode}
          onValueChange={(v) => v && set("intakeMode", v as Form["intakeMode"])}
          aria-labelledby={id("mode-label")}
          className="w-full"
          disabled={pending}
        >
          {INTAKE_MODE_OPTIONS.map((o) => {
            const Icon = o.key === "banco" ? Store : Truck;
            return (
              <ToggleGroupItem key={o.key} value={o.key} className="h-11 flex-1 text-muted-foreground data-[state=on]:bg-muted data-[state=on]:font-semibold data-[state=on]:text-foreground md:h-9">
                <Icon aria-hidden />
                {o.label}
              </ToggleGroupItem>
            );
          })}
        </ToggleGroup>
      </div>
      {f.intakeMode === "corriere" && (
        <div className="grid gap-2">
          <Label htmlFor={id("tracking")}>Tracking</Label>
          <Input
            id={id("tracking")}
            value={f.tracking}
            onChange={(e) => set("tracking", e.target.value)}
            placeholder="Numero di spedizione"
            autoComplete="off"
            maxLength={100}
            className="h-11 font-mono placeholder:font-sans md:h-9"
            disabled={pending}
          />
        </div>
      )}

      <div className="grid gap-2">
        <Label id={id("link-label")}>Pratica collegata</Label>
        {candidates.length === 0 && !f.linkedJobId ? (
          <p className="text-sm text-muted-foreground">
            Il cliente non ha pratiche in {WORKSPACES[otherWs].label.toLowerCase()} da collegare.
          </p>
        ) : (
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={0}
            orientation="vertical"
            value={f.linkedJobId ?? NONE}
            onValueChange={(v) => v && set("linkedJobId", v === NONE ? null : v)}
            aria-labelledby={id("link-label")}
            className="w-full flex-col items-stretch"
            disabled={pending}
          >
            <ToggleGroupItem value={NONE} className="h-11 justify-start gap-2 px-3 text-muted-foreground data-[state=on]:bg-muted data-[state=on]:text-foreground md:h-9">
              <Unlink aria-hidden />
              Nessuna
            </ToggleGroupItem>
            {candidates.map((c) => (
              <ToggleGroupItem key={c.id} value={c.id} className="h-11 justify-start gap-2 px-3 data-[state=on]:bg-muted data-[state=on]:font-semibold md:h-9">
                <span className={cn("size-2 rounded-full", WS_DOT[c.workspace])} aria-hidden />
                <span className="font-mono">{c.code}</span>
                <span className="truncate text-xs font-normal text-muted-foreground">{STATUS_LABELS[c.status]}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </div>

      {error && (
        <div role="alert" className="grid gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
          <p className="text-destructive">{fresh ? "La pratica è stata aggiornata da un altro utente." : error}</p>
          {fresh && (
            <>
              <p className="text-muted-foreground">Le tue modifiche restano; gli altri campi prendono i valori aggiornati.</p>
              <Button type="button" variant="outline" className="h-11 justify-self-start md:h-9" onClick={retryWithCurrent} disabled={pending}>
                <RefreshCw aria-hidden />
                Aggiorna e riprova
              </Button>
            </>
          )}
        </div>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending}>
            Annulla
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-9" disabled={pending || !!fresh}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Salva modifiche
        </Button>
      </DialogFooter>
    </form>
  );
}
