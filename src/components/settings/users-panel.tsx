"use client";

import { KeyRound, Loader2, MoreHorizontal, ShieldCheck, ShieldOff, UserPlus, UserRoundCheck, UserRoundX } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  changeRoleAction,
  createUserAction,
  resetPasswordAction,
  setUserActiveAction,
} from "@/app/(app)/impostazioni/actions";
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
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { generatePassword, newUserSchema, passwordSchema, ROLE_LABELS, type Role } from "@/domain/users";
import { useHydrated } from "@/hooks/use-hydrated";
import { initials } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SettingsCard } from "./section";
import { TempPasswordField } from "./temp-password-field";

/** What the client gets per user: no ban reason, sessions or timestamps. */
export type TeamRow = { id: string; name: string; email: string; role: Role; active: boolean; isSelf: boolean };

type Pending =
  | { kind: "role"; user: TeamRow; role: Role }
  | { kind: "active"; user: TeamRow; active: boolean }
  | null;

/** Settings → Utenti: team list, add, role, deactivate/reactivate, reset password. */
export function UsersPanel({ users }: { users: TeamRow[] }) {
  const hydrated = useHydrated();
  const [adding, setAdding] = useState(false);
  const [resetFor, setResetFor] = useState<TeamRow | null>(null);
  const [confirm, setConfirm] = useState<Pending>(null);
  const [busy, start] = useTransition();

  function runConfirm() {
    const c = confirm;
    if (!c) return;
    start(async () => {
      const r =
        c.kind === "role" ? await changeRoleAction(c.user.id, c.role) : await setUserActiveAction(c.user.id, c.active);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setConfirm(null);
      toast.success(
        c.kind === "role"
          ? `${c.user.name} ora è ${ROLE_LABELS[c.role]}`
          : c.active
            ? `${c.user.name} è di nuovo attivo`
            : `${c.user.name} è stato disattivato`,
      );
    });
  }

  const active = users.filter((u) => u.active).length;
  return (
    <SettingsCard
      id="utenti"
      title="Utenti"
      description={`${active} ${active === 1 ? "utente attivo" : "utenti attivi"}. Gli utenti disattivati non possono accedere, non ricevono pratiche né notifiche.`}
      action={
        <Button className="h-11 md:h-8" onClick={() => setAdding(true)} disabled={!hydrated} data-hydrated={hydrated}>
          <UserPlus aria-hidden />
          Aggiungi utente
        </Button>
      }
    >
      <ul className="-mx-2 divide-y">
        {users.map((u) => (
          <li key={u.id} className={cn("flex items-center gap-3 px-2 py-3", !u.active && "text-muted-foreground")}>
            <Avatar className="hidden size-9 sm:flex">
              <AvatarFallback className={cn(!u.active && "opacity-60")}>{initials(u.name)}</AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 font-medium">
                <span className="truncate">{u.name}</span>
                {u.isSelf && <Badge variant="secondary">Tu</Badge>}
              </p>
              <p className="truncate text-sm text-muted-foreground">{u.email}</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5 sm:hidden">
                <RoleBadge role={u.role} />
                <StatusBadge active={u.active} />
              </div>
            </div>
            <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
              <RoleBadge role={u.role} />
              <StatusBadge active={u.active} />
            </div>
            <UserMenu
              user={u}
              disabled={!hydrated}
              onRole={(role) => setConfirm({ kind: "role", user: u, role })}
              onActive={(a) => setConfirm({ kind: "active", user: u, active: a })}
              onReset={() => setResetFor(u)}
            />
          </li>
        ))}
      </ul>

      <NewUserDialog open={adding} onOpenChange={setAdding} />
      <ResetPasswordDialog user={resetFor} onClose={() => setResetFor(null)} />

      <AlertDialog open={confirm !== null} onOpenChange={(o) => !o && !busy && setConfirm(null)}>
        <AlertDialogContent>
          {confirm && <ConfirmText c={confirm} />}
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-8" disabled={busy}>
              Annulla
            </AlertDialogCancel>
            <AlertDialogAction
              className="h-11 md:h-8"
              variant={confirm?.kind === "active" && !confirm.active ? "destructive" : "default"}
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                runConfirm();
              }}
            >
              {busy && <Loader2 className="animate-spin" aria-hidden />}
              {confirm?.kind === "role"
                ? confirm.role === "admin"
                  ? "Rendi amministratore"
                  : "Rendi operatore"
                : confirm?.active
                  ? "Riattiva"
                  : "Disattiva"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsCard>
  );
}

function RoleBadge({ role }: { role: Role }) {
  return <Badge variant={role === "admin" ? "default" : "outline"}>{ROLE_LABELS[role]}</Badge>;
}

function StatusBadge({ active }: { active: boolean }) {
  return active ? (
    <Badge variant="outline" className="border-emerald-600/30 text-emerald-700 dark:text-emerald-400">
      Attivo
    </Badge>
  ) : (
    <Badge variant="secondary">Disattivato</Badge>
  );
}

function ConfirmText({ c }: { c: NonNullable<Pending> }) {
  const name = c.user.name;
  const [title, text] =
    c.kind === "role"
      ? c.role === "admin"
        ? [`Rendere ${name} amministratore?`, "Potrà gestire utenti, regole, condizioni e messaggi."]
        : [`Rendere ${name} operatore?`, "Non potrà più aprire le impostazioni."]
      : c.active
        ? [`Riattivare ${name}?`, "Potrà accedere di nuovo con la sua password e ricevere pratiche e notifiche."]
        : [
            `Disattivare ${name}?`,
            "Non potrà più accedere e le sue sessioni aperte vengono chiuse subito. Non riceverà nuove pratiche né notifiche. Le pratiche e lo storico restano. Puoi riattivarlo quando vuoi.",
          ];
  return (
    <AlertDialogHeader>
      <AlertDialogTitle>{title}</AlertDialogTitle>
      <AlertDialogDescription>{text}</AlertDialogDescription>
    </AlertDialogHeader>
  );
}

function UserMenu({
  user,
  disabled,
  onRole,
  onActive,
  onReset,
}: {
  user: TeamRow;
  disabled: boolean;
  onRole: (r: Role) => void;
  onActive: (a: boolean) => void;
  onReset: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="size-11 shrink-0 md:size-8" aria-label={`Azioni per ${user.name}`} disabled={disabled}>
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        {user.isSelf ? (
          <>
            <DropdownMenuLabel className="font-normal text-muted-foreground">
              Non puoi cambiare ruolo né disattivare il tuo account. La tua password si cambia dal profilo.
            </DropdownMenuLabel>
            <DropdownMenuItem asChild className="min-h-11 md:min-h-8">
              <Link href="/profilo">
                <KeyRound aria-hidden />
                Apri il profilo
              </Link>
            </DropdownMenuItem>
          </>
        ) : (
          <>
            {user.role === "admin" ? (
              <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={() => onRole("user")}>
                <ShieldOff aria-hidden />
                Rendi operatore
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={() => onRole("admin")}>
                <ShieldCheck aria-hidden />
                Rendi amministratore
              </DropdownMenuItem>
            )}
            <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={onReset}>
              <KeyRound aria-hidden />
              Reimposta password
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {user.active ? (
              <DropdownMenuItem variant="destructive" className="min-h-11 md:min-h-8" onSelect={() => onActive(false)}>
                <UserRoundX aria-hidden />
                Disattiva
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={() => onActive(true)}>
                <UserRoundCheck aria-hidden />
                Riattiva
              </DropdownMenuItem>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type NewUserErrors = Partial<Record<"name" | "email" | "password" | "role", string>>;

function NewUserDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Nuovo utente</DialogTitle>
          <DialogDescription>
            Comunica di persona email e password temporanea: potrà cambiarla dal suo profilo.
          </DialogDescription>
        </DialogHeader>
        {/* remounted at each opening: fresh fields and a new generated password */}
        {open && <NewUserForm onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function NewUserForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState(() => generatePassword());
  const [role, setRole] = useState<Role>("user");
  const [errors, setErrors] = useState<NewUserErrors>({});
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = newUserSchema.safeParse({ name, email, password, role });
    if (!v.success) {
      const next: NewUserErrors = {};
      for (const i of v.error.issues) next[i.path[0] as keyof NewUserErrors] ??= i.message;
      setErrors(next);
      document.getElementById(`new-user-${Object.keys(next)[0]}`)?.focus();
      return;
    }
    start(async () => {
      const r = await createUserAction(v.data);
      if (!r.ok) {
        const key = r.path as keyof NewUserErrors | undefined;
        if (key && ["name", "email", "password", "role"].includes(key)) setErrors({ [key]: r.error });
        else if (r.error.includes("email")) setErrors({ email: r.error });
        else toast.error(r.error);
        return;
      }
      toast.success("Utente creato", {
        description: `Comunica a ${r.member.name} l'email ${r.member.email} e la password temporanea.`,
      });
      onDone();
    });
  }

  return (
    <form onSubmit={submit} noValidate>
      <FieldGroup>
        <Field data-invalid={!!errors.name}>
          <FieldLabel htmlFor="new-user-name">Nome</FieldLabel>
          <Input
            id="new-user-name"
            className="h-11 md:h-9"
            autoComplete="off"
            value={name}
            aria-invalid={!!errors.name}
            onChange={(e) => {
              setName(e.target.value);
              setErrors((x) => ({ ...x, name: undefined }));
            }}
          />
          {errors.name && <FieldError>{errors.name}</FieldError>}
        </Field>
        <Field data-invalid={!!errors.email}>
          <FieldLabel htmlFor="new-user-email">Email</FieldLabel>
          <Input
            id="new-user-email"
            className="h-11 md:h-9"
            type="email"
            inputMode="email"
            autoComplete="off"
            value={email}
            aria-invalid={!!errors.email}
            onChange={(e) => {
              setEmail(e.target.value);
              setErrors((x) => ({ ...x, email: undefined }));
            }}
          />
          {errors.email && <FieldError>{errors.email}</FieldError>}
        </Field>
        <Field data-invalid={!!errors.password}>
          <FieldLabel htmlFor="new-user-password">Password temporanea</FieldLabel>
          <TempPasswordField
            id="new-user-password"
            value={password}
            invalid={!!errors.password}
            onChange={(v) => {
              setPassword(v);
              setErrors((x) => ({ ...x, password: undefined }));
            }}
          />
          {errors.password ? <FieldError>{errors.password}</FieldError> : <FieldDescription>Almeno 8 caratteri. Copiala prima di creare l&apos;utente.</FieldDescription>}
        </Field>
        <Field>
          <FieldLabel id="new-user-role-label">Ruolo</FieldLabel>
          <ToggleGroup
            type="single"
            variant="outline"
            aria-labelledby="new-user-role-label"
            value={role}
            onValueChange={(v) => v && setRole(v as Role)}
            className="w-full"
          >
            <ToggleGroupItem value="user" className="h-11 flex-1 md:h-9">
              {ROLE_LABELS.user}
            </ToggleGroupItem>
            <ToggleGroupItem value="admin" className="h-11 flex-1 md:h-9">
              {ROLE_LABELS.admin}
            </ToggleGroupItem>
          </ToggleGroup>
          <FieldDescription>
            {role === "admin" ? "Può gestire utenti e impostazioni." : "Lavora sulle pratiche; non vede le impostazioni."}
          </FieldDescription>
        </Field>
      </FieldGroup>
      <DialogFooter className="mt-6">
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-8" disabled={pending}>
            Annulla
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-8" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Crea utente
        </Button>
      </DialogFooter>
    </form>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: TeamRow | null; onClose: () => void }) {
  return (
    <Dialog open={user !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reimposta password</DialogTitle>
          <DialogDescription>
            {user?.name} dovrà usare la nuova password temporanea: le sue sessioni aperte vengono chiuse.
          </DialogDescription>
        </DialogHeader>
        {user && <ResetPasswordForm user={user} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function ResetPasswordForm({ user, onDone }: { user: TeamRow; onDone: () => void }) {
  const [password, setPassword] = useState(() => generatePassword());
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const v = passwordSchema.safeParse(password);
    if (!v.success) {
      setError(v.error.issues[0].message);
      return;
    }
    start(async () => {
      const r = await resetPasswordAction(user.id, v.data);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      toast.success("Password reimpostata", { description: `Comunica a ${user.name} la nuova password temporanea.` });
      onDone();
    });
  }
  return (
    <form onSubmit={submit} noValidate>
      <Field data-invalid={!!error}>
        <FieldLabel htmlFor="reset-password">Nuova password temporanea</FieldLabel>
        <TempPasswordField
          id="reset-password"
          value={password}
          invalid={!!error}
          onChange={(v) => {
            setPassword(v);
            setError(null);
          }}
        />
        {error && <FieldError>{error}</FieldError>}
      </Field>
      <DialogFooter className="mt-6">
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-8" disabled={pending}>
            Annulla
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-8" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Reimposta
        </Button>
      </DialogFooter>
    </form>
  );
}
