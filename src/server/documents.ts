import { asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { customer, device, job, jobDevice, user, type JobSignature } from "@/db/schema";
import { WORKSPACES, type Workspace } from "@/domain/catalog";
import { cleanText } from "@/domain/documents";
import { deviceTypeLabel, INTAKE_MODE_OPTIONS, isMultiDisk, URGENCY_OPTIONS } from "@/domain/intake";
import { printable } from "@/pdf/glyphs";
import { currentConditions } from "@/server/conditions";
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
  /**
   * Workspace conditions with {{custodyDays}} / {{workCopyDays}} filled in: the text the customer
   * signed (signature.conditionsSnapshot) when the job is signed, otherwise the current settings.
   */
  conditions: string;
  /** Customer status page (`/s/<publicToken>`): the receipt stub QR. */
  publicUrl: string;
  /** Operator job page: the label QR. */
  jobUrl: string;
};

/**
 * Every printed string goes through here: `cleanText` (NFC, tabs, controls, bidi/zero-width
 * characters, whitespace) then `printable` (graphemes the embedded font lacks → "?").
 */
function txt(s: string | null | undefined, multiline = false): string | null {
  return printable(cleanText(s, multiline));
}

/**
 * `unsigned`: the document as it is presented for (re)signing — no signature, current conditions
 * (the remote sign link email).
 */
export function loadDocumentData(db: Db, jobId: string, baseUrl: string, opts: { unsigned?: boolean } = {}): DocumentData | null {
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

  const company = Object.fromEntries(
    Object.entries(settings.company).map(([k, v]) => [k, typeof v === "string" ? (txt(v) ?? "") : v]),
  ) as Settings["company"];
  const devices = devs.map((d, i) => {
    const serial = txt(d.serial) ?? "";
    const printedSerial = txt(d.printedSerial);
    return {
      typeLabel: deviceTypeLabel(d.type),
      brand: txt(d.brand),
      model: txt(d.model),
      capacity: txt(d.capacity),
      serial,
      serialGenerated: d.serialGenerated,
      printedSerial: printedSerial && printedSerial !== serial ? printedSerial : null,
      disk: isMultiDisk(ws, d.type) ? { n: d.position ?? i + 1, of: devs.length } : null,
    };
  });
  const signed = opts.unsigned ? null : row.signature;
  const signature = signed ? { ...signed, name: txt(signed.name) ?? "" } : null;
  // a signed receipt reproduces what was signed, whatever the settings say today
  const conditionsText = signed?.conditionsSnapshot?.text ?? currentConditions(settings, ws).text;

  return {
    company,
    job: {
      id: row.id,
      code: row.code,
      workspace: ws,
      workspaceLabel: WORKSPACES[ws].label,
      createdAt: row.createdAt,
      urgency: label(URGENCY_OPTIONS, row.urgency),
      intakeMode: label(INTAKE_MODE_OPTIONS, row.intakeMode),
      tracking: txt(row.tracking),
      symptoms: row.symptoms.map((x) => txt(x)).filter((x): x is string => !!x),
      description: txt(row.description, true) ?? "",
      accessories: txt(row.accessories, true),
      visualCondition: txt(row.visualCondition, true),
      priorityData: txt(row.priorityData, true),
      destinationMedia: txt(row.destinationMedia, true),
      signature,
      createdBy: txt(createdBy),
    },
    customer: {
      kind: row.customer.kind,
      name: txt(row.customer.name) ?? "",
      companyName: txt(row.customer.companyName),
      taxCode: txt(row.customer.taxCode),
      phone: txt(row.customer.phone),
      email: txt(row.customer.email),
      address: txt(row.customer.address),
    },
    devices,
    conditions: txt(conditionsText, true) ?? "",
    publicUrl: `${baseUrl}/s/${row.publicToken}`,
    jobUrl: `${baseUrl}/pratiche/${row.id}`,
  };
}
