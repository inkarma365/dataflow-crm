"use client";

import { AlertTriangle, CheckCircle2, Copy, FlaskConical, Loader2, RefreshCw, ShieldAlert } from "lucide-react";
import { useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { saveShippingAction, shippingCarriersAction, verifyShippingAction } from "@/app/(app)/impostazioni/actions";
import { AddressField, addressInputId, type AddressFieldErrors } from "@/components/address/address-field";
import { CreditIndicator, useShippingCredit } from "@/components/shipping/credit-indicator";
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { addressFieldErrors, parseFormattedAddress, validateForShipping, type AddressParts, type ShipmentParty } from "@/domain/address";
import { BILLING_DATE_LABELS, BILLING_TYPE_LABELS, billingComplete, PRICING_LABELS } from "@/domain/parcel-presets";
import { PRICING_MODES, type PricingMode, type ShippingEnvironment, type ShippingSettings } from "@/domain/shipping-types";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatEuro } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { CarriersResult, ConnectionResult, ShippingSettingsView } from "@/server/shipping-settings";
import { ParcelPresetsEditor, presetErrors, type PresetErrors } from "./parcel-presets-editor";
import { SaveBar } from "./save-bar";
import { SecretField } from "./secret-field";
import { SettingsCard } from "./section";

type Secrets = { accountNumber: string; token: string | null; apiKey: string | null };
type LabContact = "name" | "phone" | "email";
type Errors = {
  accountNumber?: string;
  token?: string;
  apiKey?: string;
  lab?: Partial<Record<LabContact, string>>;
  address?: AddressFieldErrors;
  presets?: PresetErrors;
  billing?: string;
};

const ENVIRONMENTS: { key: ShippingEnvironment; label: string }[] = [
  { key: "sandbox", label: "Prova" },
  { key: "live", label: "Reale" },
];

const NO_CARRIER = "none";
const UNSET = "unset";

const LAB_ADDRESS_ID = "ship-lab-addr";

function addressOf(p: ShipmentParty): AddressParts {
  return {
    street: p.street,
    number: p.number,
    kmNumber: p.kmNumber,
    postalCode: p.postalCode,
    city: p.city,
    province: p.province,
    country: p.country,
    intercom: p.intercom,
    notes: p.notes,
    source: p.source,
    placeId: p.placeId,
    verifiedAt: p.verifiedAt,
  };
}

const secretsDirty = (s: Secrets, saved: string) => s.accountNumber.trim() !== saved || s.token !== null || s.apiKey !== null;

/** Field-level messages for a rejected save (`path` of the first zod issue). */
function errorsFromPath(path: string | undefined, message: string): Errors | null {
  const p = path?.split(".") ?? [];
  if (p[0] === "shipping" && p[1] === "lab") {
    const k = p[2];
    if (k === "name" || k === "phone" || k === "email") return { lab: { [k]: message } };
    if (k) return { address: { [k]: message } as AddressFieldErrors };
  }
  if (p[0] === "shipping" && p[1] === "parcelPresets" && p[2]) return { presets: { [p[2]]: message } };
  if (p[0] === "accountNumber" || p[0] === "token" || p[0] === "apiKey") return { [p[0]]: message };
  return null;
}

/**
 * Impostazioni › Spedizioni (UX §9): Paccofacile connection (environment, encrypted credentials,
 * "Verifica collegamento", credit), the lab as sender and recipient, parcels per device type,
 * preferred carrier, default prices and the purchase document. One SaveBar for the page.
 */
export function ShippingSettingsForm({ initial }: { initial: ShippingSettingsView }) {
  const hydrated = useHydrated();
  const [saved, setSaved] = useState({ shipping: initial.shipping, secrets: initial.secrets });
  const [shipping, setShipping] = useState<ShippingSettings>(initial.shipping);
  const [secrets, setSecrets] = useState<Secrets>({ accountNumber: initial.secrets.accountNumber ?? "", token: null, apiKey: null });
  const [errors, setErrors] = useState<Errors>({});
  const [confirmLive, setConfirmLive] = useState(false);
  const [pending, start] = useTransition();
  const [verifying, setVerifying] = useState(false);
  const [verify, setVerify] = useState<ConnectionResult | null>(null);
  const configured = saved.secrets.configured || initial.fakeTransport;
  const credit = useShippingCredit(configured);
  const [carriers, setCarriers] = useState<CarriersResult | null>(null);
  const [carriersKey, setCarriersKey] = useState(0);

  useEffect(() => {
    if (!configured) return;
    let alive = true;
    shippingCarriersAction()
      .then((r) => alive && setCarriers(r))
      .catch(() => alive && setCarriers({ ok: false, error: "Paccofacile non risponde. Riprova tra poco." }));
    return () => {
      alive = false;
    };
  }, [configured, carriersKey]);

  const connectionDirty = shipping.environment !== saved.shipping.environment || secretsDirty(secrets, saved.secrets.accountNumber ?? "");
  const dirty = useMemo(
    () => JSON.stringify(shipping) !== JSON.stringify(saved.shipping) || secretsDirty(secrets, saved.secrets.accountNumber ?? ""),
    [shipping, secrets, saved],
  );
  const live = shipping.environment === "live";
  const billingMissing = live && !billingComplete(shipping.billing);
  const lab = shipping.lab;
  const labAddress = addressOf(lab);
  const labIncomplete = Object.keys(validateForShipping(lab)).length > 0;

  const patch = (p: Partial<ShippingSettings>) => setShipping((s) => ({ ...s, ...p }));
  const setLab = (p: Partial<ShipmentParty>) => {
    setShipping((s) => ({ ...s, lab: { ...s.lab, ...p } }));
    setErrors((e) => ({ ...e, lab: undefined, address: undefined }));
  };

  function onEnvironment(v: string) {
    if (v === "live" && shipping.environment !== "live") setConfirmLive(true);
    else if (v === "sandbox") patch({ environment: "sandbox" });
  }

  function copyCompany() {
    const c = initial.company;
    const parsed = parseFormattedAddress(c.address);
    const address = parsed ? { ...parsed, notes: lab.notes, intercom: lab.intercom } : labAddress;
    setLab({ ...address, name: c.name, phone: c.phone, email: c.email || null });
    if (parsed) toast.success("Dati di Azienda copiati");
    else toast.info("Nome e contatti copiati. Inserisci l'indirizzo a mano: quello di Azienda non è nel formato «Via 1, 44121 Città (PR)».");
  }

  function validate(): Errors {
    const e: Errors = {};
    const addr = addressFieldErrors(labAddress);
    if (Object.keys(addr).length) e.address = addr;
    if ((lab.email ?? "").trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lab.email!.trim())) e.lab = { email: "Email non valida" };
    const presets = presetErrors(shipping.parcelPresets);
    if (Object.keys(presets).length) e.presets = presets;
    if (billingMissing) e.billing = "Scegli documento d'acquisto e frequenza prima di passare a Reale.";
    if (secrets.token !== null && !secrets.token.trim()) e.token = "Incolla il nuovo token, oppure annulla la sostituzione.";
    if (secrets.apiKey !== null && !secrets.apiKey.trim()) e.apiKey = "Incolla la nuova API key, oppure annulla la sostituzione.";
    if (!secrets.accountNumber.trim() && saved.secrets.accountNumber) e.accountNumber = "Account number mancante";
    return e;
  }

  function focusFirst(e: Errors) {
    const first =
      (e.accountNumber && "ship-account") ||
      (e.token && "ship-token") ||
      (e.apiKey && "ship-apikey") ||
      (e.lab && `ship-lab-${Object.keys(e.lab)[0]}`) ||
      (e.address && addressInputId(LAB_ADDRESS_ID, Object.keys(e.address)[0] as keyof AddressParts)) ||
      (e.billing && "ship-billing-type") ||
      null;
    if (first) requestAnimationFrame(() => document.getElementById(first)?.focus());
  }

  function onSave() {
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) {
      focusFirst(e);
      toast.error("Controlla i campi evidenziati");
      return;
    }
    const secretsPatch = {
      ...(secrets.accountNumber.trim() !== (saved.secrets.accountNumber ?? "") ? { accountNumber: secrets.accountNumber.trim() } : {}),
      ...(secrets.token !== null ? { token: secrets.token } : {}),
      ...(secrets.apiKey !== null ? { apiKey: secrets.apiKey } : {}),
    };
    const next = shipping;
    start(async () => {
      const r = await saveShippingAction({ shipping: next, secrets: secretsPatch });
      if (!r.ok) {
        const fe = errorsFromPath(r.path, r.error) ?? (r.error.includes("Reale") ? { billing: r.error } : null);
        if (fe) {
          setErrors(fe);
          focusFirst(fe);
        }
        toast.error(r.error);
        return;
      }
      const wasConfigured = saved.secrets.configured;
      setSaved({ shipping: next, secrets: r.secrets });
      setSecrets({ accountNumber: r.secrets.accountNumber ?? "", token: null, apiKey: null });
      setVerify(null);
      toast.success("Impostazioni spedizioni salvate.");
      if (r.secrets.configured && (connectionDirty || !wasConfigured)) {
        void credit.refresh();
        setCarriersKey((k) => k + 1);
      }
    });
  }

  function onReset() {
    setShipping(saved.shipping);
    setSecrets({ accountNumber: saved.secrets.accountNumber ?? "", token: null, apiKey: null });
    setErrors({});
  }

  async function onVerify() {
    setVerifying(true);
    setVerify(null);
    try {
      const r = await verifyShippingAction();
      setVerify(r);
      if (r.ok) credit.set({ ok: true, creditCents: r.creditCents, environment: r.environment });
    } catch {
      setVerify({ ok: false, error: "Paccofacile non risponde. Riprova tra poco." });
    } finally {
      setVerifying(false);
    }
  }

  const carrierOptions = carriers?.ok ? carriers.carriers : [];
  const preferredMissing = shipping.preferredServiceId !== null && !carrierOptions.some((c) => c.serviceId === shipping.preferredServiceId);

  return (
    <div className="space-y-6" data-hydrated={hydrated}>
      {/* 1. Connection */}
      <SettingsCard
        id="spedizioni-collegamento"
        title="Collegamento Paccofacile"
        description="Le chiavi si generano nell'area Paccofacile, sezione API."
        action={configured ? <CreditIndicator credit={credit.credit} onRefresh={credit.refresh} refreshing={credit.refreshing} className="sm:justify-end" /> : undefined}
      >
        <FieldGroup className="gap-5">
          <Field>
            <FieldLabel id="ship-env-label">Ambiente</FieldLabel>
            <ToggleGroup
              type="single"
              variant="outline"
              spacing={0}
              value={shipping.environment}
              onValueChange={onEnvironment}
              aria-labelledby="ship-env-label"
              className="w-full sm:w-72"
              disabled={pending}
            >
              {ENVIRONMENTS.map((e) => (
                <ToggleGroupItem
                  key={e.key}
                  value={e.key}
                  className={cn(
                    "h-11 flex-1 text-muted-foreground data-[state=on]:font-semibold data-[state=on]:text-foreground md:h-9",
                    e.key === "live" ? "data-[state=on]:bg-amber-500/15" : "data-[state=on]:bg-muted",
                  )}
                >
                  {e.key === "live" ? <ShieldAlert aria-hidden /> : <FlaskConical aria-hidden />}
                  {e.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            {live ? (
              <p className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                In Reale ogni acquisto scala credito vero.
              </p>
            ) : (
              <FieldDescription>In Prova le spedizioni non partono e non costano nulla.</FieldDescription>
            )}
          </Field>

          {initial.fakeTransport && (
            <p className="rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">
              Paccofacile simulato (PACCOFACILE_TRANSPORT=fake): le credenziali non servono.
            </p>
          )}

          <div className="grid gap-5 sm:grid-cols-2">
            <Field data-invalid={!!errors.accountNumber || undefined}>
              <FieldLabel htmlFor="ship-account">Account number</FieldLabel>
              <Input
                id="ship-account"
                className="h-11 font-mono md:h-9"
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                value={secrets.accountNumber}
                aria-invalid={!!errors.accountNumber || undefined}
                disabled={pending}
                onChange={(e) => {
                  setSecrets((s) => ({ ...s, accountNumber: e.target.value }));
                  setErrors((x) => ({ ...x, accountNumber: undefined }));
                }}
              />
              {errors.accountNumber && <FieldError>{errors.accountNumber}</FieldError>}
            </Field>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field data-invalid={!!errors.token || undefined}>
              <FieldLabel htmlFor="ship-token">Token</FieldLabel>
              <SecretField
                id="ship-token"
                label="Token"
                last4={saved.secrets.tokenLast4}
                value={secrets.token}
                invalid={!!errors.token}
                disabled={pending}
                onChange={(v) => {
                  setSecrets((s) => ({ ...s, token: v }));
                  setErrors((x) => ({ ...x, token: undefined }));
                }}
              />
              {errors.token && <FieldError>{errors.token}</FieldError>}
            </Field>
            <Field data-invalid={!!errors.apiKey || undefined}>
              <FieldLabel htmlFor="ship-apikey">API key</FieldLabel>
              <SecretField
                id="ship-apikey"
                label="API key"
                last4={saved.secrets.apiKeyLast4}
                value={secrets.apiKey}
                invalid={!!errors.apiKey}
                disabled={pending}
                onChange={(v) => {
                  setSecrets((s) => ({ ...s, apiKey: v }));
                  setErrors((x) => ({ ...x, apiKey: undefined }));
                }}
              />
              {errors.apiKey && <FieldError>{errors.apiKey}</FieldError>}
            </Field>
          </div>

          <div className="grid gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                className="h-11 md:h-9"
                disabled={!hydrated || verifying || pending || connectionDirty || !configured}
                aria-describedby="ship-verify-hint"
                onClick={onVerify}
              >
                {verifying ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
                Verifica collegamento
              </Button>
              <span id="ship-verify-hint" className="text-sm text-muted-foreground">
                {connectionDirty ? "Salva le modifiche per verificarle." : !configured ? "Inserisci account number, token e API key, poi salva." : ""}
              </span>
            </div>
            <div role="status" aria-live="polite" className="text-sm">
              {verify?.ok && (
                <p className="flex items-start gap-2 text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>
                    Collegato come {verify.accountName}. Credito <span className="tabular-nums">{formatEuro(verify.creditCents)}</span>.
                  </span>
                </p>
              )}
              {verify && !verify.ok && (
                <p className="flex items-start gap-2 text-destructive">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>{verify.error}</span>
                </p>
              )}
            </div>
          </div>
        </FieldGroup>
      </SettingsCard>

      {/* 2. Lab */}
      <SettingsCard
        id="spedizioni-laboratorio"
        title="Laboratorio"
        description="Mittente dei ritorni e destinatario dei ritiri."
        action={
          <Button type="button" variant="outline" className="h-11 md:h-8" onClick={copyCompany} disabled={pending}>
            <Copy aria-hidden />
            Usa i dati di Azienda
          </Button>
        }
      >
        <FieldGroup className="gap-5">
          {labIncomplete && (
            <p className="flex items-start gap-2 text-sm text-muted-foreground">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
              Servono nome, telefono e indirizzo completo per richiedere ritiri e spedizioni.
            </p>
          )}
          <div className="grid gap-5 sm:grid-cols-2">
            {(
              [
                { key: "name", label: "Nome sul pacco", props: { autoComplete: "organization", maxLength: 50 } },
                { key: "phone", label: "Telefono", props: { type: "tel", inputMode: "tel", autoComplete: "tel" } },
                { key: "email", label: "Email", props: { type: "email", inputMode: "email", autoComplete: "email" }, wide: true },
              ] as const
            ).map((f) => (
              <Field key={f.key} data-invalid={!!errors.lab?.[f.key] || undefined} className={"wide" in f ? "sm:col-span-2" : undefined}>
                <FieldLabel htmlFor={`ship-lab-${f.key}`}>{f.label}</FieldLabel>
                <Input
                  id={`ship-lab-${f.key}`}
                  className="h-11 md:h-9"
                  value={lab[f.key] ?? ""}
                  aria-invalid={!!errors.lab?.[f.key] || undefined}
                  disabled={pending}
                  onChange={(e) => setLab({ [f.key]: f.key === "email" ? e.target.value || null : e.target.value })}
                  {...f.props}
                />
                {errors.lab?.[f.key] && <FieldError>{errors.lab[f.key]}</FieldError>}
              </Field>
            ))}
          </div>
          <AddressField
            idPrefix={LAB_ADDRESS_ID}
            value={labAddress}
            onChange={(a) => setLab(a)}
            errors={errors.address}
            disabled={pending}
          />
        </FieldGroup>
      </SettingsCard>

      {/* 3. Parcels */}
      <SettingsCard
        id="spedizioni-colli"
        title="Colli per tipo di dispositivo"
        description="Precompilano il collo di ogni spedizione. Si possono sempre cambiare."
      >
        <ParcelPresetsEditor
          value={shipping.parcelPresets}
          errors={errors.presets}
          onChange={(parcelPresets) => {
            patch({ parcelPresets });
            if (errors.presets) setErrors((e) => ({ ...e, presets: undefined }));
          }}
        />
      </SettingsCard>

      {/* 4. Carrier and prices */}
      <SettingsCard id="spedizioni-costi" title="Corriere e costi">
        <FieldGroup className="gap-5">
          <Field>
            <FieldLabel htmlFor="ship-carrier">Corriere preferito</FieldLabel>
            {!configured ? (
              <p className="rounded-lg border border-dashed px-3 py-2.5 text-sm text-muted-foreground">
                Collega Paccofacile qui sopra per scegliere il corriere preferito.
              </p>
            ) : carriers && !carriers.ok ? (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-destructive">{carriers.error}</span>
                <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={() => { setCarriers(null); setCarriersKey((k) => k + 1); }}>
                  Riprova
                </Button>
              </div>
            ) : (
              <Select
                value={shipping.preferredServiceId === null ? NO_CARRIER : String(shipping.preferredServiceId)}
                onValueChange={(v) => patch({ preferredServiceId: v === NO_CARRIER ? null : Number(v) })}
                disabled={pending || carriers === null}
              >
                <SelectTrigger id="ship-carrier" className="h-11! w-full min-w-0 sm:max-w-sm md:h-9!" aria-busy={carriers === null || undefined}>
                  <SelectValue placeholder={carriers === null ? "Carico i corrieri…" : "Nessuno"} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_CARRIER}>Nessuno</SelectItem>
                  {preferredMissing && <SelectItem value={String(shipping.preferredServiceId)}>Servizio {shipping.preferredServiceId}</SelectItem>}
                  {carrierOptions.map((c) => (
                    <SelectItem key={c.serviceId} value={String(c.serviceId)}>
                      {c.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <FieldDescription>Viene preselezionato ed etichettato «Preferito». Non cambia l&apos;ordine per prezzo.</FieldDescription>
          </Field>

          <div className="grid gap-5 sm:grid-cols-2">
            {(
              [
                { key: "ritiro", label: "Ritiro: al cliente" },
                { key: "ritorno", label: "Ritorno: al cliente" },
              ] as const
            ).map((d) => (
              <Field key={d.key}>
                <FieldLabel htmlFor={`ship-pricing-${d.key}`}>{d.label}</FieldLabel>
                <Select
                  value={shipping.defaultPricing[d.key]}
                  onValueChange={(v) => patch({ defaultPricing: { ...shipping.defaultPricing, [d.key]: v as PricingMode } })}
                  disabled={pending}
                >
                  <SelectTrigger id={`ship-pricing-${d.key}`} className="h-11! w-full min-w-0 md:h-9!">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PRICING_MODES.map((m) => (
                      <SelectItem key={m} value={m}>
                        {PRICING_LABELS[m]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            ))}
          </div>

          <div className="grid gap-5 sm:grid-cols-2" role="group" aria-labelledby="ship-billing-label">
            <p id="ship-billing-label" className="sr-only">
              Documento d&apos;acquisto Paccofacile
            </p>
            <Field data-invalid={!!errors.billing || undefined}>
              <FieldLabel htmlFor="ship-billing-type">Documento d&apos;acquisto</FieldLabel>
              <Select
                value={shipping.billing.type === null ? UNSET : String(shipping.billing.type)}
                onValueChange={(v) => {
                  patch({ billing: { ...shipping.billing, type: v === UNSET ? null : (Number(v) as 1 | 2) } });
                  setErrors((e) => ({ ...e, billing: undefined }));
                }}
                disabled={pending}
              >
                <SelectTrigger id="ship-billing-type" className="h-11! w-full min-w-0 md:h-9!" aria-invalid={!!errors.billing || undefined}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNSET}>Da scegliere</SelectItem>
                  {([2, 1] as const).map((t) => (
                    <SelectItem key={t} value={String(t)}>
                      {BILLING_TYPE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field data-invalid={!!errors.billing || undefined}>
              <FieldLabel htmlFor="ship-billing-date">Frequenza fattura</FieldLabel>
              <Select
                value={shipping.billing.date === null ? UNSET : String(shipping.billing.date)}
                onValueChange={(v) => {
                  patch({ billing: { ...shipping.billing, date: v === UNSET ? null : (Number(v) as 1 | 2) } });
                  setErrors((e) => ({ ...e, billing: undefined }));
                }}
                disabled={pending}
              >
                <SelectTrigger id="ship-billing-date" className="h-11! w-full min-w-0 md:h-9!" aria-invalid={!!errors.billing || undefined}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNSET}>Da scegliere</SelectItem>
                  {([1, 2] as const).map((t) => (
                    <SelectItem key={t} value={String(t)}>
                      {BILLING_DATE_LABELS[t]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <div className="sm:col-span-2">
              {errors.billing ? (
                <FieldError>{errors.billing}</FieldError>
              ) : (
                <FieldDescription>
                  Come Paccofacile documenta ogni acquisto. Obbligatorio prima di usare l&apos;ambiente Reale.
                </FieldDescription>
              )}
            </div>
          </div>
        </FieldGroup>
      </SettingsCard>

      <SaveBar
        dirty={dirty}
        pending={pending}
        onSave={onSave}
        onReset={onReset}
        hint={dirty && billingMissing ? "Scegli il documento d'acquisto per usare Reale" : null}
      />

      <AlertDialog open={confirmLive} onOpenChange={setConfirmLive}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Passare all&apos;ambiente Reale?</AlertDialogTitle>
            <AlertDialogDescription>Da ora ogni spedizione pagata scala credito vero dal conto Paccofacile.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-9">Annulla</AlertDialogCancel>
            <AlertDialogAction
              className="h-11 md:h-9"
              onClick={() => {
                patch({ environment: "live" });
                if (!billingComplete(shipping.billing)) {
                  setErrors((e) => ({ ...e, billing: "Scegli documento d'acquisto e frequenza prima di passare a Reale." }));
                }
              }}
            >
              Passa a Reale
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
