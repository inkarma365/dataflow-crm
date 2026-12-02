"use client";

import { Copy, EyeOff, KeyRound, Loader2 } from "lucide-react";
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
import { revealSecretAction } from "@/app/(app)/pratiche/[id]/actions";

/**
 * RD password/encryption key: hidden by default; "Mostra password" asks for confirmation,
 * the server logs the reveal and returns the value. Never cached or stored on the client.
 */
export function SecretReveal({ jobId }: { jobId: string }) {
  const [confirming, setConfirming] = useState(false);
  const [value, setValue] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function reveal() {
    start(async () => {
      const r = await revealSecretAction(jobId);
      setConfirming(false);
      if (!r.ok) toast.error(r.error);
      else if (r.secret === null) toast.info("La password non è più presente");
      else setValue(r.secret);
    });
  }

  if (value !== null) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <code data-testid="secret-value" className="rounded-md bg-muted px-2 py-1 font-mono text-sm break-all">
          {value}
        </code>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-11 md:h-8"
          onClick={() =>
            navigator.clipboard?.writeText(value).then(
              () => toast.success("Copiata"),
              () => toast.error("Copia non riuscita"),
            )
          }
        >
          <Copy aria-hidden />
          Copia
        </Button>
        <Button type="button" variant="ghost" size="sm" className="h-11 md:h-8" onClick={() => setValue(null)}>
          <EyeOff aria-hidden />
          Nascondi
        </Button>
      </div>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono tracking-widest text-muted-foreground" aria-hidden>
          ••••••••
        </span>
        <Button type="button" variant="outline" size="sm" className="h-11 md:h-8" onClick={() => setConfirming(true)}>
          <KeyRound aria-hidden />
          Mostra password
        </Button>
      </div>
      <AlertDialog open={confirming} onOpenChange={(o) => !pending && setConfirming(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Mostrare la password del cliente?</AlertDialogTitle>
            <AlertDialogDescription>
              La visualizzazione viene registrata con il tuo nome e l&apos;ora. Viene cancellata alla chiusura della
              pratica.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-9" disabled={pending}>
              Annulla
            </AlertDialogCancel>
            <Button type="button" className="h-11 md:h-9" onClick={reveal} disabled={pending}>
              {pending && <Loader2 className="animate-spin" aria-hidden />}
              Mostra
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
