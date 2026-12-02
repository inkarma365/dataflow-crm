import Link from "next/link";
import { deviceTypeLabel, diskLabel } from "@/domain/intake";
import { formatDate } from "@/lib/format";
import type { JobPageData } from "@/server/job-page";
import { StatusBadge } from "./status-badge";

/** Devices of the job, each with "Altre pratiche con questo dispositivo" (via job_device). */
export function DevicesCard({ devices }: { devices: JobPageData["devices"] }) {
  const many = devices.length > 1;
  return (
    <ul className="divide-y">
      {devices.map((d, i) => (
        <li key={d.id} className="py-3 first:pt-0 last:pb-0">
          <p className="text-sm">
            {many && <span className="mr-2 text-muted-foreground">{diskLabel((d.position ?? i + 1) - 1)}</span>}
            <span className="font-medium">{deviceTypeLabel(d.type)}</span>
            {[d.brand, d.model, d.capacity].filter(Boolean).map((x) => (
              <span key={x}> · {x}</span>
            ))}
          </p>
          <p className="mt-1 flex flex-wrap items-baseline gap-x-2 text-sm">
            <span className="font-mono font-medium break-all">{d.serial}</span>
            {d.serialGenerated && <span className="text-xs text-muted-foreground">codice Dataflow</span>}
          </p>
          {d.printedSerial && (
            <p className="text-xs text-muted-foreground">
              Seriale letto sul dispositivo: <span className="font-mono">{d.printedSerial}</span>
            </p>
          )}
          {d.otherJobs.length > 0 && (
            <div className="mt-2 rounded-md bg-muted/50 p-2">
              <p className="text-xs font-medium text-muted-foreground">Altre pratiche con questo dispositivo</p>
              <ul className="mt-1 space-y-1">
                {d.otherJobs.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                    <Link href={`/pratiche/${o.id}`} className="inline-flex min-h-11 items-center font-mono font-medium underline-offset-4 hover:underline md:min-h-0">
                      {o.code}
                    </Link>
                    <span className="text-xs text-muted-foreground">{formatDate(o.createdAt)}</span>
                    <StatusBadge status={o.status} className="h-5 px-2" />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
