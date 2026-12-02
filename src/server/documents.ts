import { asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, device, job, jobDevice, user, type JobSignature } from "@/db/schema";
import { WORKSPACES, type Workspace } from "@/domain/catalog";
import { deviceTypeLabel, INTAKE_MODE_OPTIONS, isMultiDisk, URGENCY_OPTIONS } from "@/domain/intake";
import { renderTemplate } from "@/domain/templates";
import { getSettings, type Settings } from "@/server/settings";

export type DocDevice = {
  typeLabel: string;
  brand: string | null;
  model: string | null;
  capacity: string | null;
  /** Identifier on the label: the normalized serial or a generated DF- code. */
  serial: string;
  serialGenerated: boolean;
  /** Serial read on the device, only when it differs from `serial`. */
  printedSerial: string | null;
  /** "Disco N di M" for multi-disk types (NAS, RAID, server). */
  disk: { n: number; of: number } | null;
};

/**
 * What the receipt and the labels print. Built from an explicit column list: the RD secret
 * (`secretEnc`), the sign token and internal notes are never read here.
 */
export type DocumentData = {
  company: Settings["company"];
  job: {
    id: string;
    code: string;
    workspace: Workspace;
    workspaceLabel: string;
    createdAt: Date;
    urgency: string;
    intakeMode: string;
    tracking: string | null;
    symptoms: string[];
    description: string;
    accessories: string | null;
    visualCondition: string | null;
    priorityData: string | null;
    destinationMedia: string | null;
    signature: JobSignature | null;
    createdBy: string | null;
  };
  customer: {
    kind: "privato" | "azienda";
    name: string;
    companyName: string | null;
    taxCode: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
  };
  devices: DocDevice[];
  /** Workspace conditions with {{custodyDays}} / {{workCopyDays}} filled in. */
  conditions: string;
  /** Customer status page (`/s/<publicToken>`): the receipt stub QR. */
  publicUrl: string;
  /** Operator job page: the label QR. */
  jobUrl: string;
};

export function loadDocumentData(db: Db, jobId: string, baseUrl: string): DocumentData | null {
  const row = db
    .select({
      id: job.id,
      code: job.code,
      workspace: job.workspace,
      createdAt: job.createdAt,
      urgency: job.urgency,
      intakeMode: job.intakeMode,
      tracking: job.tracking,
      symptoms: job.symptoms,
      description: job.description,
      accessories: job.accessories,
      visualCondition: job.visualCondition,
      priorityData: job.priorityData,
      destinationMedia: job.destinationMedia,
      signature: job.signature,
      publicToken: job.publicToken,
      createdById: job.createdById,
      customer: {
        kind: customer.kind,
        name: customer.name,
        companyName: customer.companyName,
        taxCode: customer.taxCode,
        phone: customer.phone,
        email: customer.email,
        address: customer.address,
      },
    })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(eq(job.id, jobId))
    .get();
  if (!row) return null;

  const devs = db
    .select({
      type: device.type,
      brand: device.brand,
      model: device.model,
      capacity: device.capacity,
      serial: device.serial,
      serialGenerated: device.serialGenerated,
      printedSerial: device.printedSerial,
      position: jobDevice.position,
    })
    .from(jobDevice)
    .innerJoin(device, eq(device.id, jobDevice.deviceId))
    .where(eq(jobDevice.jobId, jobId))
    .orderBy(asc(jobDevice.position))
    .all();

  const createdBy = db.select({ name: user.name }).from(user).where(eq(user.id, row.createdById)).get()?.name ?? null;
  const settings = getSettings(db);
  const ws = row.workspace;
  const label = (opts: { key: string; label: string }[], k: string) => opts.find((o) => o.key === k)?.label ?? k;

  return {
    company: settings.company,
    job: {
      id: row.id,
      code: row.code,
      workspace: ws,
      workspaceLabel: WORKSPACES[ws].label,
      createdAt: row.createdAt,
      urgency: label(URGENCY_OPTIONS, row.urgency),
      intakeMode: label(INTAKE_MODE_OPTIONS, row.intakeMode),
      tracking: row.tracking,
      symptoms: row.symptoms,
      description: row.description,
      accessories: row.accessories,
      visualCondition: row.visualCondition,
      priorityData: row.priorityData,
      destinationMedia: row.destinationMedia,
      signature: row.signature,
      createdBy,
    },
    customer: row.customer,
    devices: devs.map((d, i) => ({
      typeLabel: deviceTypeLabel(d.type),
      brand: d.brand,
      model: d.model,
      capacity: d.capacity,
      serial: d.serial,
      serialGenerated: d.serialGenerated,
      printedSerial: d.printedSerial && d.printedSerial !== d.serial ? d.printedSerial : null,
      disk: isMultiDisk(ws, d.type) ? { n: d.position ?? i + 1, of: devs.length } : null,
    })),
    conditions: renderTemplate(settings.conditions[ws], {
      custodyDays: String(settings.custodyDays),
      workCopyDays: String(settings.workCopyDays),
    }),
    publicUrl: `${baseUrl}/s/${row.publicToken}`,
    jobUrl: `${baseUrl}/pratiche/${row.id}`,
  };
}
