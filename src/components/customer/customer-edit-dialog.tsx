"use client";

import { Building2, Loader2, Pencil, User } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { updateCustomerAction, type CustomerFormField } from "@/app/(app)/clienti/[id]/actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

/** The customer as the dialog edits it (plain data from the server). */
export type EditableCustomer = {
  id: string;
  kind: "privato" | "azienda";
  name: string;
  companyName: string | null;
  taxCode: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  privacyAcceptedAt: Date | null;
};

type Form = {
  kind: "privato" | "azienda";
  name: string;
  companyName: string;
  taxCode: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  privacyAccepted: boolean;
};

const toForm = (c: EditableCustomer): Form => ({
  kind: c.kind,
  name: c.name,
  companyName: c.companyName ?? "",
  taxCode: c.taxCode ?? "",
  phone: c.phone ?? "",
  email: c.email ?? "",
  address: c.address ?? "",
  notes: c.notes ?? "",
  privacyAccepted: !!c.privacyAcceptedAt,
});

/**
 * "Modifica cliente": a dialog with every customer field and the privacy consent. Used on the
 * customer page and in the job header (`compact`: a small text button). Changing email or phone
 * takes effect from the next message.
 */
export function CustomerEditDialog({ customer, compact = false }: { customer: EditableCustomer; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [gen, setGen] = useState(0);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) setGen((g) => g + 1); // a fresh form from the current data at every opening
        setOpen(o);
      }}
    >
      <DialogTrigger asChild>
        {compact ? (
          <Button variant="ghost" size="sm" className="-ml-2 h-11 text-muted-foreground md:h-7">
            <Pencil aria-hidden />
            Modifica cliente
          </Button>
        ) : (
          <Button variant="outline" className="h-11 md:h-9">
            <Pencil aria-hidden />
            Modifica
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <CustomerForm key={gen} customer={customer} onDone={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function CustomerForm({ customer, onDone }: { customer: EditableCustomer; onDone: () => void }) {
  const router = useRouter();
  const [f, setF] = useState<Form>(() => toForm(customer));
  const [error, setError] = useState<{ field: CustomerFormField | null; message: string } | null>(null);
  const [pending, start] = useTransition();
  const uid = useId();
  const id = (k: string) => `${uid}-${k}`;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setF((p) => ({ ...p, [k]: v }));
    if (error?.field === k) setError(null);
  };
  const azienda = f.kind === "azienda";
  const invalid = (k: CustomerFormField) => (error?.field === k ? true : undefined);
  const describedBy = (k: CustomerFormField) => (error?.field === k ? id("error") : undefined);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      // a private customer has no company name (the field is hidden, its value must not linger);
      // the consent only when the operator changed the checkbox: an untouched (possibly stale) box
      // never revokes a consent recorded meanwhile, e.g. by the customer signing the receipt
      const { privacyAccepted, ...fields } = f;
      const r = await updateCustomerAction(customer.id, {
        ...fields,
        companyName: azienda ? f.companyName : "",
        ...(privacyAccepted !== !!customer.privacyAcceptedAt ? { privacyAccepted } : {}),
      });
      if (!r.ok) {
        setError({ field: r.field, message: r.error });
        if (r.field) document.getElementById(id(r.field))?.focus();
        else router.refresh(); // e.g. removed meanwhile: show the current state
        return;
      }
      toast.success("Cliente aggiornato");
      onDone(); // the action's revalidatePath already refreshes this page
    });
  }

  const fieldError = (k: CustomerFormField) =>
    error?.field === k && (
      <p id={id("error")} role="alert" className="text-sm text-destructive">
        {error.message}
      </p>
    );

  const text = (k: "name" | "companyName" | "taxCode" | "phone" | "email" | "address", label: string, extra: React.ComponentProps<typeof Input> = {}) => (
    <div className="grid gap-2">
      <Label htmlFor={id(k)}>{label}</Label>
      <Input
        id={id(k)}
        value={f[k]}
        onChange={(e) => set(k, e.target.value)}
        aria-invalid={invalid(k)}
        aria-describedby={describedBy(k)}
        className="h-11 md:h-9"
        disabled={pending}
        {...extra}
      />
      {fieldError(k)}
    </div>
  );

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Modifica cliente</DialogTitle>
        <DialogDescription>Le modifiche a email e telefono valgono dai prossimi messaggi.</DialogDescription>
      </DialogHeader>

      <div className="grid gap-2">
        <Label id={id("kind-label")}>Tipo</Label>
        <ToggleGroup
          type="single"
          variant="outline"
          spacing={0}
          value={f.kind}
          onValueChange={(v) => v && set("kind", v as Form["kind"])}
          aria-labelledby={id("kind-label")}
          className="w-full"
          disabled={pending}
        >
          <ToggleGroupItem value="privato" className="h-11 flex-1 data-[state=on]:bg-muted data-[state=on]:font-semibold md:h-9">
            <User aria-hidden />
            Privato
          </ToggleGroupItem>
          <ToggleGroupItem value="azienda" className="h-11 flex-1 data-[state=on]:bg-muted data-[state=on]:font-semibold md:h-9">
            <Building2 aria-hidden />
            Azienda
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {azienda && text("companyName", "Ragione sociale", { autoComplete: "organization" })}
      {text("name", azienda ? "Referente" : "Nome e cognome", { autoComplete: "name" })}
      <div className="grid gap-4 sm:grid-cols-2">
        {text("phone", "Telefono", { type: "tel", inputMode: "tel", autoComplete: "tel" })}
        {text("email", "Email", { type: "email", inputMode: "email", autoComplete: "email" })}
      </div>
      {text("taxCode", azienda ? "P. IVA / Codice fiscale" : "Codice fiscale", { autoComplete: "off", className: "h-11 font-mono uppercase placeholder:font-sans md:h-9" })}
      {text("address", "Indirizzo", { autoComplete: "street-address" })}
      <div className="grid gap-2">
        <Label htmlFor={id("notes")}>Note</Label>
        <Textarea id={id("notes")} rows={3} value={f.notes} onChange={(e) => set("notes", e.target.value)} disabled={pending} />
      </div>

      <div className={cn("rounded-lg border p-3", f.privacyAccepted && "border-emerald-600/30 bg-emerald-500/5")}>
        <div className="flex min-h-11 items-center gap-3 md:min-h-0">
          <Checkbox
            id={id("privacyAccepted")}
            checked={f.privacyAccepted}
            onCheckedChange={(v) => set("privacyAccepted", v === true)}
            disabled={pending}
            className="size-5"
          />
          <Label htmlFor={id("privacyAccepted")} className="flex-1 cursor-pointer font-normal">
            Consenso privacy acquisito
          </Label>
        </div>
        <p className="mt-1 pl-8 text-xs text-muted-foreground">
          {f.privacyAccepted
            ? customer.privacyAcceptedAt
              ? `Acquisito il ${formatDate(customer.privacyAcceptedAt)}. Togli la spunta per revocarlo.`
              : "Verrà registrato con la data di oggi."
            : customer.privacyAcceptedAt
              ? "Il consenso verrà revocato."
              : "Si registra anche quando il cliente firma la ricevuta."}
        </p>
      </div>

      {error && !error.field && (
        <p id={id("error")} role="alert" className="text-sm text-destructive">
          {error.message}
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
          Salva
        </Button>
      </DialogFooter>
    </form>
  );
}
