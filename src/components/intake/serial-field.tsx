"use client";

import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Tag } from "lucide-react";
import { useEffect, useEffectEvent } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import {
  deviceTypeLabel,
  NO_SERIAL,
  serialCandidates,
  type DraftDevice,
  type SerialCandidate,
  type SerialCheckDto,
} from "@/domain/intake";
import { isNoSerial, normalizeSerial } from "@/domain/serial";
import { STATUS_LABELS, type Status } from "@/domain/status";
import { formatDate } from "@/lib/format";
import { cn, HIT_44 } from "@/lib/utils";

/** Result of the live check for one device row; `for` is the normalized serial it answers. */
export type SerialCheckState = { for: string; result: SerialCheckDto | "error" };

const DF_TYPED = /^DF-\d+$/;
const DF_MESSAGE = "I codici DF- sono assegnati dal sistema: per un dispositivo senza seriale usa «Nessun seriale»";

/** True when the row matched archived devices and the operator has not chosen yet. */
export function needsDuplicateChoice(device: DraftDevice, check: SerialCheckState | undefined): boolean {
  if (device.sameAsDeviceId || device.differentDevice) return false;
  if (!check || check.result === "error" || check.for !== normalizeSerial(device.serial)) return false;
  return serialCandidates(check.result).length > 0;
}

export function SerialField({
  id,
  device,
  check,
  error,
  onChange,
  onCheck,
}: {
  id: string;
  device: DraftDevice;
  check: SerialCheckState | undefined;
  error?: string;
  onChange: (patch: Partial<DraftDevice>) => void;
  onCheck: (normalized: string, result: SerialCheckDto | "error") => void;
}) {
  const normalized = normalizeSerial(device.serial);
  const noSerial = normalized !== "" && isNoSerial(normalized);
  const current = check && check.for === normalized ? check.result : undefined;

  const report = useEffectEvent(onCheck);
  // Live archive check, debounced 300 ms; stale answers are ignored via `for`.
  useEffect(() => {
    if (!normalized || isNoSerial(normalized)) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/devices/check?serial=${encodeURIComponent(normalized)}`, {
          signal: ctrl.signal,
          cache: "no-store",
        });
        report(normalized, res.ok ? ((await res.json()) as SerialCheckDto) : "error");
      } catch {
        if (!ctrl.signal.aborted) report(normalized, "error");
      }
    }, 300);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [normalized]);

  const candidates = current && current !== "error" ? serialCandidates(current) : [];
  const checking = !!normalized && !noSerial && current === undefined;
  const dfTyped = DF_TYPED.test(normalized) && current !== undefined && current !== "error" && !current.existing;
  const shownError = error ?? (dfTyped ? DF_MESSAGE : undefined);
  const describedBy = `${id}-hint`;

  return (
    <Field data-invalid={!!shownError || undefined}>
      <FieldLabel htmlFor={id}>Seriale</FieldLabel>
      <InputGroup className="h-11 md:h-9">
        <InputGroupInput
          id={id}
          value={device.serial}
          onChange={(e) =>
            onChange({ serial: e.target.value.toUpperCase(), sameAsDeviceId: undefined, differentDevice: undefined })
          }
          aria-invalid={!!shownError || undefined}
          aria-describedby={describedBy}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="next"
          placeholder="Scansiona o digita"
          className="h-full font-mono tracking-wide placeholder:font-sans placeholder:tracking-normal"
        />
        <InputGroupAddon align="inline-end">
          {checking && <Loader2 className="animate-spin text-muted-foreground" aria-label="Verifica in corso" />}
          {!checking && current && current !== "error" && !candidates.length && !noSerial && !dfTyped && (
            <CheckCircle2 className="text-emerald-600 dark:text-emerald-400" aria-label="Seriale nuovo" />
          )}
          <InputGroupButton
            variant="secondary"
            size="sm"
            className={cn("h-8 px-2.5 md:h-7", HIT_44)}
            onClick={() => onChange({ serial: NO_SERIAL, sameAsDeviceId: undefined, differentDevice: undefined })}
          >
            Nessun seriale
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      <div id={describedBy} className="contents">
        {noSerial && (
          <FieldDescription className="flex items-center gap-1.5">
            <Tag className="size-3.5 shrink-0" aria-hidden />
            Verrà assegnato un codice DF- da stampare in etichetta
          </FieldDescription>
        )}
        {shownError && <FieldError>{shownError}</FieldError>}
      </div>
      {candidates.length > 0 && <DuplicateChoice device={device} candidates={candidates} onChange={onChange} />}
    </Field>
  );
}

function CandidateSummary({ c, query }: { c: SerialCandidate; query: string }) {
  const d = c.device;
  const what = [deviceTypeLabel(d.type), d.brand, d.model].filter(Boolean).join(" · ");
  return (
    <div className="space-y-1.5">
      <div className="text-sm font-medium text-foreground">
        {what}
        {d.serial !== query && (
          <span className="font-normal text-muted-foreground">
            {" "}
            — identificativo <span className="font-mono">{d.serial}</span>
          </span>
        )}
      </div>
      <ul className="space-y-1">
        {c.jobs.map((j) => (
          <li key={j.id} className="flex flex-wrap items-center gap-x-2 text-sm">
            <a
              href={`/pratiche/${j.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-mono font-medium text-foreground underline underline-offset-3"
            >
              {j.code}
              <ExternalLink className="size-3" aria-hidden />
            </a>
            <span className="text-muted-foreground">
              {formatDate(j.createdAt)} · {STATUS_LABELS[j.status as Status] ?? j.status}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DuplicateChoice({
  device,
  candidates,
  onChange,
}: {
  device: DraftDevice;
  candidates: SerialCandidate[];
  onChange: (patch: Partial<DraftDevice>) => void;
}) {
  const query = normalizeSerial(device.serial);
  const chosen = candidates.find((c) => c.device.id === device.sameAsDeviceId);
  const reset = () => onChange({ sameAsDeviceId: undefined, differentDevice: undefined });

  if (chosen || device.differentDevice) {
    const lastJob = chosen?.jobs.at(-1);
    return (
      <div
        role="status"
        className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2.5 text-sm text-foreground"
      >
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
        <p className="min-w-0 flex-1">
          {chosen ? (
            <>
              Stesso dispositivo di <span className="font-mono font-medium whitespace-nowrap">{lastJob?.code ?? chosen.device.serial}</span>
              <span className="text-muted-foreground"> · lo storico resta unito</span>
            </>
          ) : (
            <>
              Altro dispositivo
              <span className="text-muted-foreground">
                {" "}
                · riceverà un codice DF- e il seriale letto resta registrato
              </span>
            </>
          )}
        </p>
        <Button type="button" variant="link" size="sm" className={cn("-my-1 h-auto p-0", HIT_44)} onClick={reset}>
          Cambia
        </Button>
      </div>
    );
  }

  const single = candidates.length === 1;
  return (
    <Alert className="border-amber-500/40 bg-amber-50 text-amber-950 dark:border-amber-400/30 dark:bg-amber-950/30 dark:text-amber-50">
      <AlertTriangle aria-hidden />
      <AlertTitle>Seriale già registrato</AlertTitle>
      <AlertDescription className="space-y-3 text-amber-950/80 dark:text-amber-50/80">
        <div>
          {single
            ? "Questo seriale è già in archivio. Controlla la pratica precedente:"
            : "Questo seriale corrisponde a più dispositivi in archivio. Scegli quello giusto:"}
        </div>
        {candidates.map((c) => (
          <div key={c.device.id} className="space-y-2 rounded-md border border-amber-500/25 bg-background/70 p-2.5">
            <CandidateSummary c={c} query={query} />
            {!single && (
              <Button
                type="button"
                size="sm"
                className="h-11 w-full md:h-8 md:w-auto"
                onClick={() => onChange({ sameAsDeviceId: c.device.id, differentDevice: undefined })}
              >
                È questo dispositivo
              </Button>
            )}
          </div>
        ))}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {single && (
            <Button
              type="button"
              className="h-11 md:h-9"
              onClick={() => onChange({ sameAsDeviceId: candidates[0].device.id, differentDevice: undefined })}
            >
              È lo stesso dispositivo
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            className="h-11 md:h-9"
            onClick={() => onChange({ differentDevice: true, sameAsDeviceId: undefined })}
          >
            È un altro dispositivo
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}
