"use client";

import { Eye, EyeOff, History, Loader2, PenLine, Printer, Store, Truck, type LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { createJobAction } from "@/app/(app)/w/[ws]/nuova/actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { symptomsFor, type Workspace } from "@/domain/catalog";
import {
  canLinkRecovery,
  deviceTypeLabel,
  draftKey,
  draftToPayload,
  emptyDraft,
  INTAKE_MODE_OPTIONS,
  isMultiDisk,
  MSG,
  newDevice,
  pickupActive,
  pickupAddressErrors,
  URGENCY_OPTIONS,
  validateDraft,
  visibleDevices,
  type CustomerOption,
  type DraftDevice,
  type FieldErrors,
  type IntakeAfter,
  type IntakeDraft,
  type StoredDraft,
  type SerialCheckDto,
} from "@/domain/intake";
import { normalizeSerial } from "@/domain/serial";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatDateTime } from "@/lib/format";
import { cn, HIT_44 } from "@/lib/utils";
import { addressInputId } from "@/components/address/address-field";
import { CustomerPicker } from "./customer-picker";
import { afterSave, autosaveDraft, discardOffered, openDrafts, resumeOffered } from "./draft-store";
import { DeviceList, DeviceTypePicker, LinkedJobPicker } from "./device-fields";
import { PickupBlock, type IntakeShipping } from "./pickup-block";
import { needsDuplicateChoice, type SerialCheckState } from "./serial-field";
import { SymptomChips } from "./symptom-chips";

export type IntakePrefill = {
  customer: CustomerOption;
  linkedJob: { id: string; code: string };
  deviceType: string;
};

type Offer = StoredDraft;

/**
 * Masks a plain text input (no type=password, so no password-manager capture).
 * Inline on purpose: the CSS pipeline drops the non-standard `-webkit-text-security`.
 * Fallback where it's unsupported: glyphs blurred into an unreadable smudge.
 */
function maskStyle(hydrated: boolean): CSSProperties {
  const supported = hydrated && typeof CSS !== "undefined" && CSS.supports("-webkit-text-security", "disc");
  return supported
    ? ({ WebkitTextSecurity: "disc" } as CSSProperties)
    : { color: "transparent", caretColor: "var(--foreground)", textShadow: "0 0 0.55em var(--foreground)" };
}

/** Fields the form renders an error next to; anything else goes to the form-level alert. */
const SHOWN = /^(customerId|deviceType|description|linkedJobId|devices\.\d+\.serial)$/;

/** Stored drafts at mount (see draft-store): never throws when storage is unavailable. */
function openStored(key: string, ws: Workspace): { offer: Offer | null; work: IntakeDraft | null } {
  try {
    return openDrafts(localStorage, key, ws);
  } catch {
    return { offer: null, work: null };
  }
}

function omit(e: FieldErrors, keys: string[]): FieldErrors {
  if (!keys.some((k) => k in e)) return e;
  const next = { ...e };
  for (const k of keys) delete next[k];
  return next;
}

/**
 * "Nuova presa in carico": Cliente · Dispositivo · Problema, with live serial check,
 * draft autosave in localStorage and a sticky action bar on mobile.
 */
export function IntakeForm({
  workspace,
  userId,
  prefill,
  shipping = null,
}: {
  workspace: Workspace;
  /** Current user: drafts are stored per user. */
  userId: string;
  prefill?: IntakePrefill;
  /** Paccofacile configured: the "Ritiro dal cliente" block with Ingresso = Corriere (null: as before). */
  shipping?: IntakeShipping | null;
}) {
  // Remount once hydrated so the stored draft can be read in a state initializer
  // (the server render never sees localStorage).
  const hydrated = useHydrated();
  return (
    <IntakeFormInner key={hydrated ? "client" : "server"} hydrated={hydrated} ws={workspace} userId={userId} prefill={prefill} shipping={shipping} />
  );
}

function IntakeFormInner({
  hydrated,
  ws,
  userId,
  prefill,
  shipping,
}: {
  hydrated: boolean;
  ws: Workspace;
  userId: string;
  prefill?: IntakePrefill;
  shipping: IntakeShipping | null;
}) {
  const storageKey = draftKey(ws, userId);
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  // A stored draft is offered even with a ?da= prefill and is never replaced before the user
  // chooses; work typed meanwhile lives in its own key and is restored after a reload. With a
  // prefill the prefill wins over that restored work (the link was opened on purpose).
  const [stored] = useState(() => (hydrated ? openStored(storageKey, ws) : { offer: null, work: null }));
  const [offer, setOffer] = useState<Offer | null>(stored.offer);
  const [draft, setDraft] = useState<IntakeDraft>(() => (stored.work && !prefill ? stored.work : emptyDraft(ws, prefill)));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [checks, setChecks] = useState<Record<string, SerialCheckState>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState<IntakeAfter | null>(null);
  const [showSecret, setShowSecret] = useState(false);
  const alertRef = useRef<HTMLDivElement>(null);
  const [addressTried, setAddressTried] = useState(false);
  const preferredService = useRef<number | null>(null);
  const onPreferred = useCallback((id: number | null) => {
    preferredService.current = id;
  }, []);
  const dirty = useRef(false);
  const saved = useRef(false);

  // Autosave on every user change (never before the first one, never after saving). While
  // "Riprendi bozza" is on offer the work goes to a key of its own, so neither draft is lost.
  useEffect(() => {
    if (!dirty.current || saved.current) return;
    try {
      autosaveDraft(localStorage, storageKey, draft, !!offer, new Date());
    } catch {
      // storage full or disabled: the form keeps working without a draft
    }
  }, [draft, storageKey, offer]);

  const update = (fn: (d: IntakeDraft) => IntakeDraft, clear: string[] = []) => {
    dirty.current = true;
    setDraft(fn);
    if (clear.length) setErrors((e) => omit(e, clear));
  };
  const set = <K extends keyof IntakeDraft>(key: K, value: IntakeDraft[K], clear: string[] = []) =>
    update((d) => ({ ...d, [key]: value }), clear);

  const onCheck = useCallback((key: string, normalized: string, result: SerialCheckDto | "error") => {
    setChecks((c) => ({ ...c, [key]: { for: normalized, result } }));
  }, []);

  const rows = visibleDevices(draft);
  const multi = isMultiDisk(ws, draft.deviceType);
  const rd = ws === "rd";

  function setType(type: string) {
    const allowed = symptomsFor(type);
    update((d) => ({ ...d, deviceType: type, symptoms: d.symptoms.filter((s) => allowed.includes(s)) }), ["deviceType"]);
  }
  function changeDevice(i: number, patch: Partial<DraftDevice>) {
    update((d) => ({ ...d, devices: d.devices.map((x, j) => (j === i ? { ...x, ...patch } : x)) }), [`devices.${i}.serial`]);
  }
  function addDisk() {
    const nd = newDevice();
    update((d) => ({ ...d, devices: [...visibleDevices(d), nd] }));
    requestAnimationFrame(() => document.getElementById(`dev-${nd.key}-serial`)?.focus());
  }
  function removeDisk(i: number) {
    update((d) => ({ ...d, devices: d.devices.filter((_, j) => j !== i) }), Object.keys(errors).filter((k) => k.startsWith("devices.")));
  }

  function focusFirstError() {
    const el = formRef.current?.querySelector<HTMLElement>('[data-invalid="true"], [data-slot="alert"]');
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const inputs = [...el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
    const target =
      inputs.find((i) => !i.value) ?? inputs[0] ?? el.querySelector<HTMLElement>("button") ?? (el === alertRef.current ? el : null);
    target?.focus({ preventScroll: true });
  }

  function showErrors(e: FieldErrors, formLevel?: string) {
    const shown: FieldErrors = {};
    const other: string[] = formLevel ? [formLevel] : [];
    for (const [k, msg] of Object.entries(e)) {
      if (SHOWN.test(k)) shown[k] = msg;
      else if (/^devices\.\d+\.type$/.test(k)) shown.deviceType = msg;
      else other.push(msg);
    }
    flushSync(() => {
      setErrors(shown);
      setFormError(other.length ? other.join(" · ") : null);
    });
    focusFirstError();
  }

  async function submit(after: IntakeAfter) {
    if (pending) return;
    const pendingChoice = rows.flatMap((d, i) => (needsDuplicateChoice(d, checks[d.key]) ? [i] : []));
    const local = validateDraft(draft, pendingChoice);
    if (Object.keys(local).length) {
      showErrors(local);
      toast.error("Controlla i campi evidenziati");
      return;
    }
    const pickup = pickupActive(draft, !!shipping);
    if (pickup) {
      const missing = Object.keys(pickupAddressErrors(draft)) as (keyof ReturnType<typeof pickupAddressErrors>)[];
      if (missing.length) {
        flushSync(() => setAddressTried(true));
        document.getElementById(addressInputId("pickup-address", missing[0]))?.focus();
        toast.error("Serve l'indirizzo completo per richiedere il ritiro.");
        return;
      }
    }
    setPending(after);
    setFormError(null);
    try {
      const r = await createJobAction(draftToPayload(draft, { active: pickup, serviceId: preferredService.current }), after, draft.intakeId);
      if (r.ok) {
        saved.current = true;
        // clears this intake's key; a draft still on offer is offered once more, then dropped
        try {
          afterSave(localStorage, storageKey, offer);
        } catch {}
        toast.success(after === "ritiro" ? `Pratica ${r.code} salvata. Scegli il corriere.` : `Pratica ${r.code} creata`);
        router.push(r.url);
        return;
      }
      const fieldErrors = { ...r.fieldErrors };
      if (r.duplicate) {
        const { deviceIndex, existing } = r.duplicate;
        const dev = rows[deviceIndex];
        if (dev) {
          setChecks((c) => ({ ...c, [dev.key]: { for: normalizeSerial(dev.serial), result: existing } }));
          setDraft((d) => ({
            ...d,
            devices: d.devices.map((x) => (x.key === dev.key ? { ...x, sameAsDeviceId: undefined, differentDevice: undefined } : x)),
          }));
          fieldErrors[`devices.${deviceIndex}.serial`] = MSG.duplicateChoice;
        }
      }
      showErrors(fieldErrors, r.formError);
      toast.error(r.duplicate ? "Seriale già registrato: indica se è lo stesso dispositivo" : r.formError ?? "Controlla i campi evidenziati");
    } catch {
      flushSync(() => setFormError("Connessione non riuscita. Controlla la rete e riprova."));
      alertRef.current?.focus();
      toast.error("Connessione non riuscita: controlla la rete e riprova");
    } finally {
      if (!saved.current) setPending(null);
    }
  }

  const disabled = !hydrated || !!pending;

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(e) => e.preventDefault()}
      className="mx-auto grid max-w-3xl gap-4 md:gap-6"
      aria-busy={!!pending}
    >
      {offer && (
        <DraftOffer
          offer={offer}
          onResume={() => {
            try {
              resumeOffered(localStorage, storageKey);
            } catch {}
            setDraft(offer.draft);
            setChecks({});
            setErrors({});
            setOffer(null);
          }}
          onDiscard={() => {
            try {
              discardOffered(localStorage, storageKey);
            } catch {}
            setOffer(null);
          }}
        />
      )}

      <Section n={1} ws={ws} title="Cliente">
        <CustomerPicker
          value={draft.customer}
          onChange={(c) =>
            // a link and a pickup address completed in the block belong to that customer: changing
            // customer drops them (incl. the ?da= prefill), so B is never saved with A's address
            update(
              (d) => {
                const same = !!c && c.id === d.customer?.id;
                return { ...d, customer: c, linkedJob: same ? d.linkedJob : null, pickup: same ? d.pickup : { ...d.pickup, address: null } };
              },
              ["customerId", "linkedJobId"],
            )
          }
          error={errors.customerId}
        />
      </Section>

      <Section n={2} ws={ws} title={multi ? "Dispositivi" : "Dispositivo"}>
        <DeviceTypePicker ws={ws} value={draft.deviceType} onChange={setType} error={errors.deviceType} />
        <DeviceList
          ws={ws}
          type={draft.deviceType}
          devices={draft.devices}
          checks={checks}
          errors={errors}
          onDeviceChange={changeDevice}
          onAdd={addDisk}
          onRemove={removeDisk}
          onCheck={onCheck}
        />
        {canLinkRecovery(ws, draft.deviceType) && (
          <LinkedJobPicker
            customerId={draft.customer?.id ?? null}
            value={draft.linkedJob}
            onChange={(j) => set("linkedJob", j, ["linkedJobId"])}
            error={errors.linkedJobId}
          />
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="accessories">Accessori consegnati</FieldLabel>
            <Input
              id="accessories"
              value={draft.accessories}
              onChange={(e) => set("accessories", e.target.value)}
              placeholder="Es. alimentatore, cavo USB"
              className="h-11 md:h-9"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="visual">Condizioni visive</FieldLabel>
            <Input
              id="visual"
              value={draft.visualCondition}
              onChange={(e) => set("visualCondition", e.target.value)}
              placeholder="Es. graffi sul case, etichetta strappata"
              className="h-11 md:h-9"
            />
          </Field>
        </div>
      </Section>

      <Section n={3} ws={ws} title="Problema">
        {draft.deviceType && symptomsFor(draft.deviceType).length > 0 && (
          <Field>
            <FieldLabel id="symptoms-label">Sintomi</FieldLabel>
            <SymptomChips
              type={draft.deviceType}
              value={draft.symptoms}
              onChange={(v) => set("symptoms", v)}
              labelledBy="symptoms-label"
            />
          </Field>
        )}
        <Field data-invalid={!!errors.description || undefined}>
          <FieldLabel htmlFor="description">Descrizione del problema</FieldLabel>
          <Textarea
            id="description"
            value={draft.description}
            onChange={(e) => set("description", e.target.value, ["description"])}
            aria-invalid={!!errors.description || undefined}
            aria-describedby={errors.description ? "description-error" : undefined}
            placeholder="Cosa è successo e cosa chiede il cliente"
            rows={3}
            className="min-h-24 text-base md:text-sm"
          />
          <FieldError id="description-error">{errors.description}</FieldError>
        </Field>

        {rd && (
          <>
            <Field>
              <FieldLabel htmlFor="priority">Dati prioritari</FieldLabel>
              <Textarea
                id="priority"
                value={draft.priorityData}
                onChange={(e) => set("priorityData", e.target.value)}
                placeholder="Es. cartella Foto 2024, file contabilità"
                rows={2}
                className="min-h-16 text-base md:text-sm"
              />
            </Field>
            <div className="grid gap-4 md:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="device-lock">Password / cifratura</FieldLabel>
                <InputGroup className="h-11 md:h-9">
                  {/* Deliberately not type=password: the customer's secret must never be offered
                      to the browser password manager. Masked via inline style (see maskStyle). */}
                  <InputGroupInput
                    id="device-lock"
                    name="device-lock-note"
                    type="text"
                    value={draft.secret}
                    onChange={(e) => set("secret", e.target.value)}
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    data-1p-ignore
                    data-lpignore="true"
                    data-bwignore
                    data-form-type="other"
                    data-masked={!showSecret}
                    style={showSecret ? undefined : maskStyle(hydrated)}
                    className="h-full"
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton
                      size="icon-sm"
                      aria-label={showSecret ? "Nascondi password" : "Mostra password"}
                      aria-pressed={showSecret}
                      onClick={() => setShowSecret((s) => !s)}
                      className={HIT_44}
                    >
                      {showSecret ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
                <FieldDescription>Conservata cifrata, mai stampata in ricevuta.</FieldDescription>
              </Field>
              <Field>
                <FieldLabel htmlFor="destination">Supporto di destinazione</FieldLabel>
                <Input
                  id="destination"
                  value={draft.destinationMedia}
                  onChange={(e) => set("destinationMedia", e.target.value)}
                  placeholder="Es. HDD esterno fornito dal cliente"
                  className="h-11 md:h-9"
                />
              </Field>
            </div>
          </>
        )}

        <div className="grid gap-4 md:grid-cols-2">
          <Segmented
            id="urgency"
            label="Urgenza"
            value={draft.urgency}
            options={URGENCY_OPTIONS}
            onChange={(v) => set("urgency", v)}
            itemClass={(k) =>
              k === "priorita"
                ? "data-[state=on]:bg-amber-500/15 data-[state=on]:text-amber-800 dark:data-[state=on]:text-amber-300"
                : k === "emergenza"
                  ? "data-[state=on]:bg-destructive/15 data-[state=on]:text-destructive"
                  : "data-[state=on]:bg-muted"
            }
          />
          <Segmented
            id="intake-mode"
            label="Ingresso"
            value={draft.intakeMode}
            options={INTAKE_MODE_OPTIONS}
            onChange={(v) => set("intakeMode", v)}
            icons={{ banco: Store, corriere: Truck }}
            itemClass={() => "data-[state=on]:bg-muted"}
          />
        </div>
        {draft.intakeMode === "corriere" && shipping && (
          <PickupBlock
            draft={draft}
            shipping={shipping}
            onPickup={(pickup) => set("pickup", pickup)}
            onTracking={(t) => set("tracking", t)}
            onPreferred={onPreferred}
            addressErrors={addressTried && Object.keys(pickupAddressErrors(draft)).length ? pickupAddressErrors(draft) : null}
          />
        )}
        {draft.intakeMode === "corriere" && !shipping && (
          <Field>
            <FieldLabel htmlFor="tracking">Tracking</FieldLabel>
            <Input
              id="tracking"
              value={draft.tracking}
              onChange={(e) => set("tracking", e.target.value)}
              placeholder="Numero di spedizione"
              autoComplete="off"
              className="h-11 font-mono placeholder:font-sans md:h-9"
            />
          </Field>
        )}
      </Section>

      {formError && (
        <Alert ref={alertRef} variant="destructive" tabIndex={-1} className="outline-none focus-visible:ring-[3px] focus-visible:ring-destructive/30">
          <AlertTitle>Pratica non salvata</AlertTitle>
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur md:static md:z-auto md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none">
        <div className="mx-auto flex max-w-3xl items-center gap-2 md:justify-end">
          <Button
            type="button"
            variant="outline"
            aria-label="Salva e stampa"
            disabled={disabled}
            onClick={() => submit("print")}
            className="h-12 flex-1 md:h-9 md:flex-none"
          >
            {pending === "print" ? <Loader2 className="animate-spin" aria-hidden /> : <Printer aria-hidden />}
            <span className="md:hidden">Stampa</span>
            <span className="hidden md:inline">Salva e stampa</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            aria-label="Salva e firma"
            disabled={disabled}
            onClick={() => submit("sign")}
            className="h-12 flex-1 md:h-9 md:flex-none"
          >
            {pending === "sign" ? <Loader2 className="animate-spin" aria-hidden /> : <PenLine aria-hidden />}
            <span className="md:hidden">Firma</span>
            <span className="hidden md:inline">Salva e firma</span>
          </Button>
          {pickupActive(draft, !!shipping) ? (
            <Button
              type="button"
              disabled={disabled}
              onClick={() => submit("ritiro")}
              className="h-12 flex-[1.4] bg-brand text-sm leading-tight whitespace-normal text-brand-foreground hover:bg-brand/90 md:h-9 md:flex-none md:px-6"
            >
              {pending === "ritiro" && <Loader2 className="animate-spin" aria-hidden />}
              Salva e richiedi ritiro
            </Button>
          ) : (
            <Button
              type="button"
              disabled={disabled}
              onClick={() => submit("open")}
              className="h-12 flex-[1.4] bg-brand text-base text-brand-foreground hover:bg-brand/90 md:h-9 md:flex-none md:px-6 md:text-sm"
            >
              {pending === "open" && <Loader2 className="animate-spin" aria-hidden />}
              Salva
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}

const SECTION_DOT: Record<Workspace, string> = {
  rd: "bg-ws-rd/12 text-ws-rd",
  re: "bg-ws-re/20 text-foreground",
};

function Section({ n, ws, title, children }: { n: number; ws: Workspace; title: string; children: ReactNode }) {
  const id = `section-${n}`;
  return (
    <section aria-labelledby={id} className="grid gap-5 rounded-xl border bg-card p-4 md:p-6">
      <h2 id={id} className="flex items-center gap-2.5 text-base font-semibold">
        <span
          className={cn("flex size-6 items-center justify-center rounded-full text-xs font-semibold", SECTION_DOT[ws])}
          aria-hidden
        >
          {n}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Segmented<K extends string>({
  id,
  label,
  value,
  options,
  onChange,
  icons,
  itemClass,
}: {
  id: string;
  label: string;
  value: K;
  options: { key: K; label: string }[];
  onChange: (v: K) => void;
  icons?: Partial<Record<K, LucideIcon>>;
  itemClass: (k: K) => string;
}) {
  return (
    <Field>
      <FieldLabel id={`${id}-label`}>{label}</FieldLabel>
      <ToggleGroup
        type="single"
        variant="outline"
        spacing={0}
        value={value}
        onValueChange={(v) => v && onChange(v as K)}
        aria-labelledby={`${id}-label`}
        className="w-full"
      >
        {options.map((o) => {
          const Icon: LucideIcon | undefined = icons?.[o.key];
          return (
            <ToggleGroupItem
              key={o.key}
              value={o.key}
              className={cn("h-11 flex-1 text-muted-foreground data-[state=on]:font-semibold md:h-9", itemClass(o.key), "data-[state=on]:text-foreground")}
            >
              {Icon && <Icon aria-hidden />}
              {o.label}
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
    </Field>
  );
}

function DraftOffer({ offer, onResume, onDiscard }: { offer: Offer; onResume: () => void; onDiscard: () => void }) {
  const d = offer.draft;
  const summary = [
    d.customer?.name,
    d.deviceType && deviceTypeLabel(d.deviceType),
    d.devices.map((x) => x.serial.trim()).filter(Boolean).join(", "),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      role="region"
      aria-label="Bozza non salvata"
      className="flex flex-col gap-3 rounded-xl border border-brand/30 bg-brand/5 p-3 sm:flex-row sm:items-center md:p-4"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <History className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden />
        <div className="min-w-0">
          <p className="font-medium">Hai una bozza non salvata</p>
          <p className="text-sm text-muted-foreground">
            {offer.ignoredOnce
              ? "Hai già salvato una pratica senza riprenderla: se ne salvi un'altra, questa bozza verrà scartata."
              : "Quello che scrivi ora viene salvato a parte: la bozza resta qui finché non scegli."}
          </p>
          <p className="truncate text-sm text-muted-foreground">
            {offer.savedAt.getTime() > 0 && `${formatDateTime(offer.savedAt)} · `}
            {summary || "Presa in carico iniziata"}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={onDiscard}>
          Scarta
        </Button>
        <Button type="button" className="h-11 md:h-8" onClick={onResume}>
          Riprendi bozza
        </Button>
      </div>
    </div>
  );
}
