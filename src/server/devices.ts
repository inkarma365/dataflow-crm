import { z } from "@/lib/zod-it";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { device, job, jobDevice } from "@/db/schema";
import { formatDeviceCode } from "@/domain/codes";
import { isNoSerial, normalizeSerial } from "@/domain/serial";
import { nextSequence } from "@/server/sequences";

export type Device = typeof device.$inferSelect;

const optText = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

export const intakeDevice = z.object({
  type: z.string().min(1, "Scegli il tipo di dispositivo"),
  brand: optText,
  model: optText,
  capacity: optText,
  serial: z.string().default(""),
  sameAsDeviceId: z.string().optional(),
  differentDevice: z.boolean().optional(),
  position: z.number().int().positive().optional(),
});
export type IntakeDevice = z.input<typeof intakeDevice>;

export class DuplicateSerialError extends Error {
  existingDeviceId: string;
  /** Index in `input.devices`; -1 when unknown (set by createJob). */
  deviceIndex: number;
  constructor(existingDeviceId: string, deviceIndex = -1) {
    super("Seriale già presente in archivio");
    this.name = "DuplicateSerialError";
    this.existingDeviceId = existingDeviceId;
    this.deviceIndex = deviceIndex;
  }
}

type DeviceHistory = {
  device: Device;
  jobs: { id: string; code: string; createdAt: Date; status: string }[];
};

export type SerialCheck = {
  normalized: string;
  noSerial: boolean;
  existing: DeviceHistory | null;
  /** Devices whose printedSerial equals the input (excluding `existing`). */
  printedMatches: DeviceHistory[];
};

function historyOf(db: Db, dev: Device): DeviceHistory {
  const jobs = db
    .select({ id: job.id, code: job.code, createdAt: job.createdAt, status: job.status })
    .from(jobDevice)
    .innerJoin(job, eq(job.id, jobDevice.jobId))
    .where(eq(jobDevice.deviceId, dev.id))
    .orderBy(job.createdAt)
    .all();
  return { device: dev, jobs };
}

function printedDevices(db: Db, normalized: string, excludeId?: string): Device[] {
  return db
    .select()
    .from(device)
    .where(eq(device.printedSerial, normalized))
    .all()
    .filter((d) => d.id !== excludeId);
}

export function checkSerial(db: Db, raw: string): SerialCheck {
  const normalized = normalizeSerial(raw);
  if (normalized === "" || isNoSerial(normalized)) {
    return { normalized, noSerial: true, existing: null, printedMatches: [] };
  }
  const dev = db.select().from(device).where(eq(device.serial, normalized)).get();
  return {
    normalized,
    noSerial: false,
    existing: dev ? historyOf(db, dev) : null,
    printedMatches: printedDevices(db, normalized, dev?.id).map((d) => historyOf(db, d)),
  };
}

export class InvalidSerialError extends Error {
  /** Index in `input.devices`; -1 when unknown (set by createJob). */
  deviceIndex: number;
  constructor(message: string, deviceIndex = -1) {
    super(message);
    this.name = "InvalidSerialError";
    this.deviceIndex = deviceIndex;
  }
}

function createDevice(
  db: Db,
  d: { type: string; brand?: string; model?: string; capacity?: string },
  serial: string,
  generated: boolean,
  printedSerial: string | null,
  now: Date,
): string {
  const id = crypto.randomUUID();
  db.insert(device)
    .values({
      id,
      type: d.type,
      brand: d.brand ?? null,
      model: d.model ?? null,
      capacity: d.capacity ?? null,
      serial,
      serialGenerated: generated,
      printedSerial,
      createdAt: now,
    })
    .run();
  return id;
}

/** Next DF code not already present in device.serial (skips collisions). */
function generatedSerial(db: Db): string {
  for (;;) {
    const code = formatDeviceCode(nextSequence(db, "device:DF"));
    if (!db.select({ id: device.id }).from(device).where(eq(device.serial, code)).get()) return code;
  }
}

/** Resolve (find or create) the device for an intake row. */
export function resolveDevice(
  db: Db,
  d: IntakeDevice,
  now: Date = new Date(),
): { deviceId: string; serial: string; generated: boolean } {
  const p = intakeDevice.parse(d);
  const normalized = normalizeSerial(p.serial);
  // 1. empty / zeros → generated DF serial
  if (normalized === "" || isNoSerial(normalized)) {
    const serial = generatedSerial(db);
    return { deviceId: createDevice(db, p, serial, true, null, now), serial, generated: true };
  }
  const existing = db.select().from(device).where(eq(device.serial, normalized)).get();
  if (!existing && /^DF-\d+$/.test(normalized)) {
    throw new InvalidSerialError(
      "I codici DF- sono assegnati dal sistema: per un dispositivo senza seriale usa «Nessun seriale»",
    );
  }
  const candidates = [...(existing ? [existing] : []), ...printedDevices(db, normalized, existing?.id)];
  if (candidates.length === 0) {
    return { deviceId: createDevice(db, p, normalized, false, null, now), serial: normalized, generated: false };
  }
  // 2. same physical device (exact-serial device or a printedSerial match) → reuse
  const same = p.sameAsDeviceId ? candidates.find((c) => c.id === p.sameAsDeviceId) : undefined;
  if (same) {
    const patch: Partial<Pick<Device, "brand" | "model">> = {};
    if (!same.brand && p.brand) patch.brand = p.brand;
    if (!same.model && p.model) patch.model = p.model;
    if (Object.keys(patch).length) db.update(device).set(patch).where(eq(device.id, same.id)).run();
    return { deviceId: same.id, serial: same.serial, generated: same.serialGenerated };
  }
  // 3. different device with the same printed serial → DF serial, keep printed
  if (p.differentDevice) {
    const serial = generatedSerial(db);
    return { deviceId: createDevice(db, p, serial, true, normalized, now), serial, generated: true };
  }
  // 4. no valid choice made (arbitrary sameAsDeviceId is rejected too)
  throw new DuplicateSerialError(candidates[0].id);
}
