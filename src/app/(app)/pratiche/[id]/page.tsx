import { asc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getDb } from "@/db/client";
import { customer, device, job, jobDevice } from "@/db/schema";
import { DEVICE_TYPES } from "@/domain/catalog";
import { diskLabel } from "@/domain/intake";
import { requireUser } from "@/lib/session";

// Placeholder: Task 9 replaces it with the full job page.
export default async function PraticaPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const db = getDb();
  const row = db
    .select({ code: job.code, workspace: job.workspace, customerName: customer.name })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .where(eq(job.id, id))
    .get();
  if (!row) notFound();
  const devices = db
    .select({ id: device.id, type: device.type, serial: device.serial, position: jobDevice.position })
    .from(jobDevice)
    .innerJoin(device, eq(device.id, jobDevice.deviceId))
    .where(eq(jobDevice.jobId, id))
    .orderBy(asc(jobDevice.position))
    .all();
  const many = devices.length > 1;
  return (
    <div className="space-y-4">
      <h1 className="font-mono text-2xl font-semibold tracking-tight">{row.code}</h1>
      <p className="text-muted-foreground">{row.customerName}</p>
      <ul className="space-y-1">
        {devices.map((d, i) => (
          <li key={d.id} className="text-sm">
            {many && <span className="mr-2 text-muted-foreground">{diskLabel((d.position ?? i + 1) - 1)}</span>}
            {DEVICE_TYPES[row.workspace].find((t) => t.key === d.type)?.label ?? d.type} ·{" "}
            <span className="font-mono">{d.serial}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
