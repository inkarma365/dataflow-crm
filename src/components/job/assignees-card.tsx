"use client";

import { Loader2, UserPlus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { addAssigneeAction, removeAssigneeAction } from "@/app/(app)/pratiche/[id]/edit-actions";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

type Person = { id: string; name: string };

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");

/**
 * "Assegnatari": who works on the job. Add from the active users (only the new person is
 * notified), remove with the ×; the last assignee cannot be removed. `closed` (riconsegnata /
 * annullata): read-only, the server refuses changes too.
 */
export function AssigneesCard({ jobId, assignees, users, closed = false }: { jobId: string; assignees: Person[]; users: Person[]; closed?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const assigned = new Set(assignees.map((a) => a.id));
  const available = users.filter((u) => !assigned.has(u.id));
  const last = assignees.length <= 1;

  function run(userId: string, fn: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) {
    setBusy(userId);
    start(async () => {
      const r = await fn();
      setBusy(null);
      if (!r.ok) {
        toast.error(r.error);
        router.refresh();
        return;
      }
      toast.success(done); // the action's revalidatePath refreshes the page
    });
  }

  return (
    <div className="space-y-3">
      {assignees.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nessuno</p>
      ) : (
        <ul className="space-y-1" aria-label="Assegnatari">
          {assignees.map((a) => (
            <li key={a.id} className="flex min-h-7 items-center gap-2.5">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-[0.7rem] font-semibold text-muted-foreground" aria-hidden>
                {initials(a.name)}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm">{a.name}</span>
              {!closed && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="size-11 text-muted-foreground md:size-7"
                  aria-label={`Rimuovi ${a.name}`}
                  title={last ? "Deve restare almeno un assegnatario" : `Rimuovi ${a.name}`}
                  disabled={last || pending}
                  onClick={() => run(a.id, () => removeAssigneeAction(jobId, a.id), `${a.name} rimosso dagli assegnatari`)}
                >
                  {busy === a.id ? <Loader2 className="animate-spin" aria-hidden /> : <X aria-hidden />}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {closed ? (
        <p className="text-xs text-muted-foreground">Pratica chiusa: gli assegnatari non si modificano.</p>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-11 w-full md:h-8 md:w-auto" disabled={pending || available.length === 0}>
              {busy && !assigned.has(busy) ? <Loader2 className="animate-spin" aria-hidden /> : <UserPlus aria-hidden />}
              {available.length === 0 ? "Tutti già assegnati" : "Aggiungi"}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-48">
            <DropdownMenuLabel className="text-xs text-muted-foreground">Assegna a</DropdownMenuLabel>
            {available.map((u) => (
              <DropdownMenuItem
                key={u.id}
                className="min-h-11 md:min-h-8"
                onSelect={() => run(u.id, () => addAssigneeAction(jobId, u.id), `Pratica assegnata a ${u.name}`)}
              >
                {u.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
