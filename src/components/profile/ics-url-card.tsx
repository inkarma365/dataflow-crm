"use client";

import { Check, Copy, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { regenerateIcsLinkAction } from "@/app/(app)/calendario/actions";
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
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useHydrated } from "@/hooks/use-hydrated";

/**
 * Profile card: the personal calendar subscription link (ICS feed of the events assigned to me).
 * Mount on /profilo with `url = icsFeedUrl(getDeps().baseUrl, ensureIcalToken(getDb(), user.id))`.
 */
export function IcsUrlCard({ url: initialUrl }: { url: string }) {
  const hydrated = useHydrated();
  const inputId = useId();
  const [url, setUrl] = useState(initialUrl);
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [pending, start] = useTransition();
  const webcal = url.replace(/^https?:/, "webcal:");

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      (document.getElementById(inputId) as HTMLInputElement | null)?.select();
      toast.error("Copia non riuscita: seleziona il link e copialo a mano");
    }
  }

  function regenerate() {
    start(async () => {
      const r = await regenerateIcsLinkAction();
      setConfirm(false);
      if (!r.ok) return void toast.error(r.error);
      setUrl(r.url);
      toast.success("Nuovo link creato", { description: "Aggiorna l'abbonamento nei tuoi calendari." });
    });
  }

  return (
    <Card data-hydrated={hydrated}>
      <CardHeader>
        <CardTitle className="font-semibold">
          <h2>Calendario sul telefono</h2>
        </CardTitle>
        <CardDescription>
          I tuoi appuntamenti (ultimi 30 giorni e prossimi 6 mesi) in Google Calendar o nel Calendario di Apple. Chi ha il
          link li vede: non condividerlo.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-2">
          <Label htmlFor={inputId}>Link di abbonamento</Label>
          <div className="flex gap-2">
            <Input
              id={inputId}
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              className="h-11 min-w-0 font-mono text-xs md:h-9"
            />
            <Button type="button" variant="outline" className="h-11 shrink-0 md:h-9" onClick={copy} disabled={!hydrated}>
              {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
              {copied ? "Copiato" : "Copia"}
            </Button>
          </div>
          <p className="sr-only" aria-live="polite">
            {copied ? "Link copiato" : ""}
          </p>
        </div>

        <ul className="space-y-2 text-sm text-muted-foreground">
          <li>
            <span className="font-medium text-foreground">Google Calendar</span> (dal computer): Altri calendari → + → Da URL,
            incolla il link. Google lo aggiorna ogni qualche ora.
          </li>
          <li>
            <span className="font-medium text-foreground">iPhone / Mac</span>:{" "}
            <a href={webcal} className="font-medium text-foreground underline underline-offset-4">
              apri il link nel Calendario
            </a>{" "}
            oppure Impostazioni → Calendario → Account → Aggiungi account → Altro → Aggiungi calendario sottoscritto.
          </li>
        </ul>

        <Button type="button" variant="ghost" className="-ml-2 h-11 text-muted-foreground md:h-9" onClick={() => setConfirm(true)} disabled={!hydrated}>
          <RefreshCw aria-hidden />
          Rigenera link
        </Button>
      </CardContent>

      <AlertDialog open={confirm} onOpenChange={(o) => !pending && setConfirm(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rigenerare il link?</AlertDialogTitle>
            <AlertDialogDescription>
              Usalo se il link è finito nelle mani sbagliate. Dopo dovrai abbonarti di nuovo nei tuoi calendari.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <p className="flex gap-2 text-sm text-amber-700 dark:text-amber-400">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            Il link attuale smette subito di funzionare: i calendari abbonati non si aggiorneranno più.
          </p>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-9" disabled={pending}>
              Annulla
            </AlertDialogCancel>
            <Button type="button" variant="destructive" className="h-11 md:h-9" onClick={regenerate} disabled={pending}>
              {pending && <Loader2 className="animate-spin" aria-hidden />}
              Rigenera
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
