"use client";

import { Loader2, Pencil, Store, Truck, Unlink } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { editJobAction } from "@/app/(app)/pratiche/[id]/edit-actions";
import { SymptomChips } from "@/components/intake/symptom-chips";
import { WS_DOT } from "@/components/shell/nav-items";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { WORKSPACES, type Workspace } from "@/domain/catalog";
import { INTAKE_MODE_OPTIONS, URGENCY_OPTIONS } from "@/domain/intake";
import { STATUS_LABELS } from "@/domain/status";
import { cn } from "@/lib/utils";
import type { LinkCandidate } from "@/server/job-edit";

/** The editable (non-device) fields as the job page shows them. */
export type EditableJob = {
  id: string;
  workspace: Workspace;
  /** job.updatedAt (epoch ms) of the page: the edit is refused if the job changed since. */
  updatedAt: number;
  urgency: "standard" | "priorita" | "emergenza";
  symptoms: string[];
  description: string;
  accessories: string | null;
  visualCondition: string | null;
  intakeMode: "banco" | "corriere";
  tracking: string | null;
  priorityData: string | null;
  destinationMedia: string | null;
  linkedJobId: string | null;
};

type Form = Omit<EditableJob, "id" | "workspace" | "updatedAt" | "accessories" | "visualCondition" | "tracking" | "priorityData" | "destinationMedia"> & {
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

const URGENCY_ON: Record<string, string> = {
  standard: "data-[state=on]:bg-muted",
  priorita: "data-[state=on]:bg-amber-500/15 data-[state=on]:text-amber-800 dark:data-[state=on]:text-amber-300",
  emergenza: "data-[state=on]:bg-destructive/15 data-[state=on]:text-destructive",
};

/**
 * "Modifica pratica": urgency, symptoms, description, accessories, visual condition, intake mode
 * and tracking, RD priority data and destination media, and the linked job (same customer, other
 * workspace). Device identity and the RD password are not edited here. The form is filled from
 * the page data when the dialog opens; a change by someone else meanwhile → "ricarica".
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
  // captured at opening: a background refresh must not make a stale form look fresh
  const [seen] = useState(job.updatedAt);
  const [f, setF] = useState<Form>(() => toForm(job));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((p) => ({ ...p, [k]: v }));
  const rd = job.workspace === "rd";
  const otherWs: Workspace = rd ? "re" : "rd";

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (f.description.trim().length < 3) {
      setError("Descrivi il problema (almeno 3 caratteri)");
      document.getElementById(id("description"))?.focus();
      return;
    }
    setError(null);
    start(async () => {
      const r = await editJobAction(
        job.id,
        {
          urgency: f.urgency,
          symptoms: f.symptoms,
          description: f.description,
          accessories: f.accessories,
          visualCondition: f.visualCondition,
          intakeMode: f.intakeMode,
          tracking: f.intakeMode === "corriere" ? f.tracking : "", // no tracking for counter intake
          ...(rd ? { priorityData: f.priorityData, destinationMedia: f.destinationMedia } : {}),
          linkedJobId: f.linkedJobId,
        },
        seen,
      );
      if (!r.ok) {
        setError(r.error);
        router.refresh(); // e.g. stale: the page shows the current data, the form keeps the error
        return;
      }
      toast.success("Pratica aggiornata");
      onDone(); // the action's revalidatePath already refreshes this page
    });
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
        <DialogDescription>Le modifiche vengono annotate nella cronologia. Dispositivi e password non si cambiano da qui.</DialogDescription>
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
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending}>
            Annulla
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-9" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Salva modifiche
        </Button>
      </DialogFooter>
    </form>
  );
}
