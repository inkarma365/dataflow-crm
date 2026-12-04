"use client";

import { ArrowDown, ArrowUp, Loader2, MoreHorizontal, Pin, PinOff, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { deleteTaskAction, pinAction } from "@/app/(app)/todo/actions";
import {
  AlertDialog,
  AlertDialogAction,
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { PinKind } from "@/domain/priority";
import { cn } from "@/lib/utils";

/** Where a row sits in its reorderable list (for Su / Giù, the single-tap alternative to dragging). */
export type RowMove = { first: boolean; last: boolean; by: (delta: -1 | 1) => void };

type Result = { ok: true } | { ok: false; error: string };

/**
 * "⋯" of a home row: Fissa in cima / Togli dalla cima, Sposta su / giù in reorderable lists, Elimina
 * for tasks (with a confirmation). The 44 px trigger sits above the row's full-size link.
 */
export function RowMenu({
  label,
  kind,
  refId,
  pinned,
  move,
  canDelete = false,
  disabled = false,
}: {
  /** Row name for the trigger ("Azioni per <label>"). */
  label: string;
  kind: PinKind;
  refId: string;
  pinned: boolean;
  move: RowMove | null;
  canDelete?: boolean;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState(false);

  function run(fn: () => Promise<Result>, done?: string) {
    start(async () => {
      const r = await fn();
      if (!r.ok) {
        toast.error(r.error);
        router.refresh();
        return;
      }
      if (done) toast.success(done);
    });
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="relative z-10 size-11 shrink-0 text-muted-foreground md:size-8"
            aria-label={`Azioni per ${label}`}
            disabled={disabled || pending}
          >
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <MoreHorizontal aria-hidden />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          {!pinned && (
            <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={() => run(() => pinAction(kind, refId, true))}>
              <Pin aria-hidden />
              Fissa in cima
            </DropdownMenuItem>
          )}
          {move && (
            <>
              <DropdownMenuItem className="min-h-11 md:min-h-8" disabled={move.first} onSelect={() => move.by(-1)}>
                <ArrowUp aria-hidden />
                Sposta su
              </DropdownMenuItem>
              <DropdownMenuItem className="min-h-11 md:min-h-8" disabled={move.last} onSelect={() => move.by(1)}>
                <ArrowDown aria-hidden />
                Sposta giù
              </DropdownMenuItem>
            </>
          )}
          {pinned && (
            <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={() => run(() => pinAction(kind, refId, false))}>
              <PinOff aria-hidden />
              Togli dalla cima
            </DropdownMenuItem>
          )}
          {canDelete && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" className="min-h-11 md:min-h-8" onSelect={() => setConfirm(true)}>
                <Trash2 aria-hidden />
                Elimina
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {canDelete && (
        <DeleteTaskDialog
          open={confirm}
          onOpenChange={setConfirm}
          title={label}
          onConfirm={() => run(() => deleteTaskAction(refId), "Attività eliminata")}
        />
      )}
    </>
  );
}

export function DeleteTaskDialog({
  open,
  onOpenChange,
  title,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Eliminare l&apos;attività?</AlertDialogTitle>
          <AlertDialogDescription className={cn("break-words")}>«{title}» sparisce per tutti. Non si può annullare.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 md:h-9">Annulla</AlertDialogCancel>
          <AlertDialogAction variant="destructive" className="h-11 md:h-9" onClick={onConfirm}>
            Elimina
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
