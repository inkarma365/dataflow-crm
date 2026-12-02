import { eq } from "drizzle-orm";
import { ChevronLeft, Mail, MapPin, Phone } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { CustomerEditDialog } from "@/components/customer/customer-edit-dialog";
import { JobsTable } from "@/components/job/jobs-table";
import { Card, CardContent } from "@/components/ui/card";
import { getDb } from "@/db/client";
import { customer } from "@/db/schema";
import { formatDate } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { listJobs } from "@/server/job-list";
import { getSettings } from "@/server/settings";

export const metadata: Metadata = { title: "Cliente · Dataflow CRM" };

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[9rem_1fr] sm:gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words whitespace-pre-wrap">{children}</dd>
    </div>
  );
}

/** Customer card: contact data and every job in both workspaces. */
export default async function ClientePage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const db = getDb();
  const c = db.select().from(customer).where(eq(customer.id, id)).get();
  if (!c) notFound();
  const jobs = listJobs(db, { customerId: id, status: "tutte" });
  const { staleDays } = getSettings(db);
  const company = c.kind === "azienda" && c.companyName;
  const open = jobs.filter((j) => j.status !== "riconsegnato" && j.status !== "annullato").length;

  return (
    <>
      <Link
        href="/clienti"
        className="-ml-1 mb-3 inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground md:min-h-0"
      >
        <ChevronLeft className="size-4" aria-hidden />
        Clienti
      </Link>
      <div className="mb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight break-words">{company ? c.companyName : c.name}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {company ? `Azienda · referente ${c.name}` : "Privato"} · cliente dal {formatDate(c.createdAt)}
            </p>
          </div>
          <CustomerEditDialog customer={c} />
        </div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {c.phone && (
            <a href={`tel:${c.phone.replace(/[^\d+]/g, "")}`} className="inline-flex min-h-11 items-center gap-1.5 underline-offset-4 hover:underline md:min-h-0">
              <Phone className="size-4 text-muted-foreground" aria-hidden />
              {c.phone}
            </a>
          )}
          {c.email && (
            <a href={`mailto:${c.email}`} className="inline-flex min-h-11 min-w-0 items-center gap-1.5 underline-offset-4 hover:underline md:min-h-0">
              <Mail className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{c.email}</span>
            </a>
          )}
          {c.address && (
            <span className="inline-flex min-h-11 items-center gap-1.5 md:min-h-0">
              <MapPin className="size-4 text-muted-foreground" aria-hidden />
              {c.address}
            </span>
          )}
        </div>
      </div>

      <Card className="mb-6">
        <CardContent>
          <dl className="space-y-2 text-sm">
            {c.taxCode && <Row label={company ? "P. IVA / CF" : "Codice fiscale"}>{c.taxCode}</Row>}
            <Row label="Privacy">
              {c.privacyAcceptedAt ? (
                `Consenso del ${formatDate(c.privacyAcceptedAt)}`
              ) : (
                <span className="text-muted-foreground">Consenso non registrato</span>
              )}
            </Row>
            {c.notes && <Row label="Note">{c.notes}</Row>}
          </dl>
        </CardContent>
      </Card>

      <h2 className="mb-3 font-semibold">
        Pratiche <span className="font-normal text-muted-foreground">· {jobs.length}{open > 0 && ` (${open} ${open === 1 ? "aperta" : "aperte"})`}</span>
      </h2>
      <JobsTable rows={jobs} staleDays={staleDays} showWorkspace showCustomer={false} empty="Nessuna pratica per questo cliente." />
    </>
  );
}
