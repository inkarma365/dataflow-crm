"use client";

import {
  Box,
  ChevronsUpDown,
  CircuitBoard,
  Cpu,
  Database,
  Gamepad2,
  HardDrive,
  Link2,
  MemoryStick,
  Plus,
  Server,
  Smartphone,
  TabletSmartphone,
  Trash2,
  Usb,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { linkableJobsAction } from "@/app/(app)/w/[ws]/nuova/actions";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { DEVICE_TYPES, type Workspace } from "@/domain/catalog";
import {
  diskLabel,
  isMultiDisk,
  showsCapacity,
  type DraftDevice,
  type FieldErrors,
  type LinkableJob,
  type SerialCheckDto,
} from "@/domain/intake";
import { STATUS_LABELS, type Status } from "@/domain/status";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SerialField, type SerialCheckState } from "./serial-field";

const TYPE_ICONS: Record<string, LucideIcon> = {
  hdd: HardDrive,
  ssd: MemoryStick,
  nas: Database,
  raid: Server,
  usb_sd: Usb,
  smartphone: Smartphone,
  server: Server,
  altro: Box,
  pcb_hdd_ssd: CircuitBoard,
  scheda_pc: Cpu,
  console: Gamepad2,
  smartphone_tablet: TabletSmartphone,
  elettronica_varia: Zap,
};

const SELECTED: Record<Workspace, string> = {
  rd: "data-[state=on]:border-ws-rd data-[state=on]:bg-ws-rd/10 data-[state=on]:text-foreground data-[state=on]:ring-1 data-[state=on]:ring-ws-rd [&[data-state=on]_svg]:text-ws-rd",
  re: "data-[state=on]:border-ws-re data-[state=on]:bg-ws-re/15 data-[state=on]:text-foreground data-[state=on]:ring-1 data-[state=on]:ring-ws-re [&[data-state=on]_svg]:text-ws-re",
};

/** Big tappable tiles for the device type (one type per intake). */
export function DeviceTypePicker({
  ws,
  value,
  onChange,
  error,
}: {
  ws: Workspace;
  value: string;
  onChange: (type: string) => void;
  error?: string;
}) {
  const types = DEVICE_TYPES[ws];
  return (
    <Field data-invalid={!!error || undefined}>
      <FieldLabel id="device-type-label" className="sr-only">
        Tipo di dispositivo
      </FieldLabel>
      <ToggleGroup
        type="single"
        variant="outline"
        value={value}
        onValueChange={(v) => v && onChange(v)}
        aria-labelledby="device-type-label"
        aria-invalid={!!error || undefined}
        className={cn(
          "grid w-full items-stretch gap-2",
          ws === "rd" ? "grid-cols-4 md:grid-cols-8" : "grid-cols-3 md:grid-cols-5",
        )}
      >
        {types.map((t) => {
          const Icon = TYPE_ICONS[t.key] ?? Box;
          return (
            <ToggleGroupItem
              key={t.key}
              value={t.key}
              className={cn(
                "h-auto min-h-16 flex-col gap-1.5 px-1 py-2.5 text-xs leading-tight font-medium whitespace-normal text-muted-foreground hover:text-foreground md:text-[0.8rem] [&_svg:not([class*='size-'])]:size-5",
                SELECTED[ws],
              )}
            >
              <Icon aria-hidden />
              <span className="text-center text-balance">{t.label}</span>
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
      <FieldError>{error}</FieldError>
    </Field>
  );
}

function TextField({
  id,
  label,
  value,
  onChange,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        className="h-11 md:h-9"
      />
    </Field>
  );
}

/** One physical device: serial first (it identifies the device), then brand/model/capacity. */
function DeviceRow({
  ws,
  type,
  index,
  device,
  check,
  errors,
  multi,
  onChange,
  onRemove,
  onCheck,
}: {
  ws: Workspace;
  type: string;
  index: number;
  device: DraftDevice;
  check: SerialCheckState | undefined;
  errors: FieldErrors;
  multi: boolean;
  onChange: (patch: Partial<DraftDevice>) => void;
  onRemove?: () => void;
  onCheck: (key: string, normalized: string, result: SerialCheckDto | "error") => void;
}) {
  const id = `dev-${device.key}`;
  const capacity = showsCapacity(ws, type);
  const body = (
    <div className="grid gap-4">
      <SerialField
        id={`${id}-serial`}
        device={device}
        check={check}
        error={errors[`devices.${index}.serial`]}
        onChange={onChange}
        onCheck={(n, r) => onCheck(device.key, n, r)}
      />
      <div className={cn("grid gap-4", capacity ? "grid-cols-2 md:grid-cols-3" : "grid-cols-2")}>
        <TextField id={`${id}-brand`} label="Marca" value={device.brand} onChange={(brand) => onChange({ brand })} placeholder="Es. WD" />
        <TextField id={`${id}-model`} label="Modello" value={device.model} onChange={(model) => onChange({ model })} />
        {capacity && (
          <div className="col-span-2 md:col-span-1">
            <TextField
              id={`${id}-capacity`}
              label="Capacità"
              value={device.capacity}
              onChange={(c) => onChange({ capacity: c })}
              placeholder="Es. 2 TB"
            />
          </div>
        )}
      </div>
    </div>
  );
  if (!multi) return body;
  const legendId = `${id}-legend`;
  return (
    <div role="group" aria-labelledby={legendId} className="rounded-lg border p-3 md:p-4">
      <div className="mb-3 flex items-center justify-between">
        <p id={legendId} className="text-sm font-semibold">
          {diskLabel(index)}
        </p>
        {onRemove && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="-my-1 size-11 text-muted-foreground md:size-8"
            onClick={onRemove}
            aria-label={`Rimuovi ${diskLabel(index)}`}
          >
            <Trash2 aria-hidden />
          </Button>
        )}
      </div>
      {body}
    </div>
  );
}

export function DeviceList({
  ws,
  type,
  devices,
  checks,
  errors,
  onDeviceChange,
  onAdd,
  onRemove,
  onCheck,
}: {
  ws: Workspace;
  type: string;
  devices: DraftDevice[];
  checks: Record<string, SerialCheckState>;
  errors: FieldErrors;
  onDeviceChange: (index: number, patch: Partial<DraftDevice>) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
  onCheck: (key: string, normalized: string, result: SerialCheckDto | "error") => void;
}) {
  const multi = isMultiDisk(ws, type);
  const rows = multi ? devices : devices.slice(0, 1);
  return (
    <div className="grid gap-3">
      {rows.map((d, i) => (
        <DeviceRow
          key={d.key}
          ws={ws}
          type={type}
          index={i}
          device={d}
          check={checks[d.key]}
          errors={errors}
          multi={multi}
          onChange={(patch) => onDeviceChange(i, patch)}
          onRemove={multi && rows.length > 1 ? () => onRemove(i) : undefined}
          onCheck={onCheck}
        />
      ))}
      {multi && (
        <Button type="button" variant="outline" className="h-11 border-dashed md:h-9" onClick={onAdd}>
          <Plus aria-hidden />
          Aggiungi disco
        </Button>
      )}
    </div>
  );
}

/** RE PCB repairs: optional link to a recovery (RD) job of the same customer. */
export function LinkedJobPicker({
  customerId,
  value,
  onChange,
  error,
}: {
  customerId: string | null;
  value: { id: string; code: string } | null;
  onChange: (v: { id: string; code: string } | null) => void;
  error?: string;
}) {
  const [open, setOpen] = useState(false);
  const [jobs, setJobs] = useState<{ for: string; items: LinkableJob[] }>({ for: "", items: [] });

  useEffect(() => {
    if (!customerId) return;
    let stale = false;
    linkableJobsAction(customerId)
      .then((items) => !stale && setJobs({ for: customerId, items }))
      .catch(() => !stale && setJobs({ for: customerId, items: [] }));
    return () => {
      stale = true;
    };
  }, [customerId]);

  const items = jobs.for === customerId ? jobs.items : [];
  const loading = !!customerId && jobs.for !== customerId;
  return (
    <Field data-invalid={!!error || undefined}>
      <FieldLabel htmlFor="linked-job">Collega a pratica di recupero</FieldLabel>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id="linked-job"
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            disabled={!customerId && !value}
            className="h-11 w-full justify-between font-normal md:h-9"
          >
            <span className={cn("flex items-center gap-2 truncate", !value && "text-muted-foreground")}>
              <Link2 aria-hidden />
              {value ? <span className="font-mono text-foreground">{value.code}</span> : "Nessun collegamento"}
            </span>
            <ChevronsUpDown className="opacity-50" aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-(--radix-popover-trigger-width) min-w-72 p-0" align="start">
          <Command>
            <CommandInput placeholder="Cerca codice…" />
            <CommandList>
              <CommandEmpty>{loading ? "Caricamento…" : "Nessuna pratica di recupero per questo cliente."}</CommandEmpty>
              <CommandGroup>
                {value && (
                  <CommandItem
                    value="nessun collegamento"
                    onSelect={() => {
                      onChange(null);
                      setOpen(false);
                    }}
                    className="min-h-11 md:min-h-8"
                  >
                    Nessun collegamento
                  </CommandItem>
                )}
                {items.map((j) => (
                  <CommandItem
                    key={j.id}
                    value={`${j.code} ${j.devices}`}
                    data-checked={value?.id === j.id}
                    onSelect={() => {
                      onChange({ id: j.id, code: j.code });
                      setOpen(false);
                    }}
                    className="min-h-11 md:min-h-8"
                  >
                    <div className="min-w-0">
                      <p className="font-mono font-medium">{j.code}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[j.devices, formatDate(j.createdAt), STATUS_LABELS[j.status as Status] ?? j.status]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {!customerId ? (
        <FieldDescription>Seleziona prima il cliente per vedere le sue pratiche di recupero.</FieldDescription>
      ) : (
        <FieldDescription>Facoltativo: la scheda da riparare viene da un recupero dati.</FieldDescription>
      )}
      <FieldError>{error}</FieldError>
    </Field>
  );
}
