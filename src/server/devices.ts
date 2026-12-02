import { z } from "zod";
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
  type: z.string().min(1),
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

export type SerialCheck = {
  normalized: string;
  noSerial: boolean;
  existing: {
    device: Device;
    jobs: { id: string; code: string; createdAt: Date; status: string }[];
  } | null;
};

export function checkSerial(db: Db, raw: string): SerialCheck {
  const normalized = normalizeSerial(raw);
  if (normalized === "" || isNoSerial(normalized)) {
    return { normalized, noSerial: true, existing: null };
  }
  const dev = db.select().from(device).where(eq(device.serial, normalized)).get();
  if (!dev) return { normalized, noSerial: false, existing: null };
  const jobs = db
    .select({ id: job.id, code: job.code, createdAt: job.createdAt, status: job.status })
    .from(jobDevice)
    .innerJoin(job, eq(job.id, jobDevice.jobId))
    .where(eq(jobDevice.deviceId, dev.id))
    .orderBy(job.createdAt)
    .all();
  return { normalized, noSerial: false, existing: { device: dev, jobs } };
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

const generatedSerial = (db: Db) => formatDeviceCode(nextSequence(db, "device:DF"));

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
  if (!existing) {
    return { deviceId: createDevice(db, p, normalized, false, null, now), serial: normalized, generated: false };
  }
  // 2. same physical device → reuse, fill missing brand/model
  if (p.sameAsDeviceId && p.sameAsDeviceId === existing.id) {
    const patch: Partial<Pick<Device, "brand" | "model">> = {};
    if (!existing.brand && p.brand) patch.brand = p.brand;
    if (!existing.model && p.model) patch.model = p.model;
    if (Object.keys(patch).length) db.update(device).set(patch).where(eq(device.id, existing.id)).run();
    return { deviceId: existing.id, serial: existing.serial, generated: existing.serialGenerated };
  }
  // 3. different device with the same printed serial → DF serial, keep printed
  if (p.differentDevice) {
    const serial = generatedSerial(db);
    return { deviceId: createDevice(db, p, serial, true, normalized, now), serial, generated: true };
  }
  // 4. no choice made
  throw new DuplicateSerialError(existing.id);
}
