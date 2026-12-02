"use client";

import { ArrowRight, ChevronDown, Loader2, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { isTerminal, STATUS_LABELS, STATUSES, suggestedNext, type Status } from "@/domain/status";
import { useHydrated } from "@/hooks/use-hydrated";
import { HIT_44 } from "@/lib/utils";
import { changeStatusAction } from "@/app/(app)/pratiche/[id]/actions";
import { StatusDot } from "./status-badge";
import { WHATSAPP_UNAVAILABLE, WhatsAppButton } from "./whatsapp-button";

const EMAIL_RESULT: Record<string, string> = {
  non_inviata_no_email: "Email non inviata: il cliente non ha un'email.",
  disattivata: "Email al cliente non inviata.",
  errore: "Invio dell'email non riuscito: avvisa il cliente in altro modo.",
};

/**
 * Header status actions: primary "→ <suggested next>" and the "Cambia stato" menu. Both open
 * the same confirm dialog (email switch); on success a toast offers "Avvisa su WhatsApp".
 */
export function StatusActions({
  jobId,
  status,
  emailEnabled,
  customerEmail,
  clearsSecret,
}: {
  jobId: string;
  status: Status;
  /** Template email switch per status (Impostazioni → Messaggi). */
  emailEnabled: Record<Status, boolean>;
  customerEmail: string | null;
  /** The job still holds an RD secret (cleared by terminal statuses). */
  clearsSecret: boolean;
}) {
  const hydrated = useHydrated();
  const router = useRouter();
  const [target, setTarget] = useState<Status | null>(null);
  const [sendEmail, setSendEmail] = useState(true);
  const [pending, start] = useTransition();
  const next = suggestedNext(status);

  function open(to: Status) {
    setTarget(to);
    setSendEmail(emailEnabled[to] && !!customerEmail);
  }

  function confirm() {
    if (!target) return;
    const to = target;
    start(async () => {
      const r = await changeStatusAction(jobId, to, sendEmail, status);
      if (!r.ok) {
        toast.error(r.error);
        setTarget(null);
        router.refresh(); // e.g. changed meanwhile by someone else: show the current state
        return;
      }
      setTarget(null);
      const emailLine = r.emailStatus === "inviata" ? "Email inviata al cliente." : EMAIL_RESULT[r.emailStatus];
      const id = toast.success(`Stato: ${r.label}`, {
        description: r.whatsappUrl ? emailLine : `${emailLine} WhatsApp: ${WHATSAPP_UNAVAILABLE.toLowerCase()}.`,
        duration: 12_000,
        action: (
          <WhatsAppButton
            url={r.whatsappUrl}
            eventId={r.eventId}
            size="sm"
            className="ml-auto"
            onDone={() => toast.dismiss(id)}
          />
        ),
      });
    });
  }

  const others = STATUSES.filter((s) => s.key !== status);
  const emailDisabledReason = !customerEmail
    ? "Il cliente non ha un'email"
    : target && !emailEnabled[target]
      ? "Email disattivata per questo stato nelle impostazioni"
      : null;

  return (
    <div className="flex w-full gap-2 sm:w-auto" data-hydrated={hydrated}>
      {next && (
        <Button
          type="button"
          className="h-11 flex-1 sm:flex-none md:h-9"
          aria-label={`Passa a ${STATUS_LABELS[next]}`}
          disabled={!hydrated}
          onClick={() => open(next)}
        >
          <ArrowRight aria-hidden />
          {STATUS_LABELS[next]}
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            className={next ? "h-11 md:h-9" : "h-11 flex-1 sm:flex-none md:h-9"}
            disabled={!hydrated}
          >
            Cambia stato
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuLabel className="text-xs text-muted-foreground">Passa a…</DropdownMenuLabel>
          {others.map((s) => (
            <DropdownMenuItem key={s.key} className="min-h-11 md:min-h-8" onSelect={() => open(s.key)}>
              <StatusDot status={s.key} />
              {s.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={target !== null} onOpenChange={(o) => !o && !pending && setTarget(null)}>
        <AlertDialogContent>
          {target && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Passare a «{STATUS_LABELS[target]}»?</AlertDialogTitle>
                <AlertDialogDescription>
                  Da «{STATUS_LABELS[status]}» a «{STATUS_LABELS[target]}». Il cambio resta nella cronologia.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
                <div className="min-w-0 space-y-0.5">
                  <Label htmlFor="status-send-email">Invia email al cliente</Label>
                  <p className="truncate text-xs text-muted-foreground">
                    {emailDisabledReason ?? customerEmail}
                  </p>
                </div>
                <Switch
                  id="status-send-email"
                  checked={sendEmail}
                  onCheckedChange={setSendEmail}
                  disabled={!!emailDisabledReason || pending}
                  className={HIT_44}
                />
              </div>
              {clearsSecret && isTerminal(target) && (
                <p className="flex gap-2 text-sm text-amber-700 dark:text-amber-400">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  La password del cliente verrà cancellata definitivamente.
                </p>
              )}
              <AlertDialogFooter>
                <AlertDialogCancel className="h-11 md:h-9" disabled={pending}>
                  Annulla
                </AlertDialogCancel>
                {/* plain Button: AlertDialogAction would close the dialog before the action resolves */}
                <Button type="button" className="h-11 md:h-9" onClick={confirm} disabled={pending}>
                  {pending && <Loader2 className="animate-spin" aria-hidden />}
                  Conferma
                </Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
