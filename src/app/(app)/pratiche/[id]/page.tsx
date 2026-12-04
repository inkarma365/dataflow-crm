import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { JobEventsList, JobEventsProvider } from "@/components/calendar/job-events";
import { AssigneesCard } from "@/components/job/assignees-card";
import { DevicesCard } from "@/components/job/devices";
import { DocumentsCard, PrintPrompt } from "@/components/job/documents";
import { EditJobDialog } from "@/components/job/edit-job-dialog";
import { JobHeader } from "@/components/job/header";
import { LinkedJobs } from "@/components/job/linked-jobs";
import { NoteComposer } from "@/components/job/notes";
import { PhotosCard } from "@/components/job/photos";
import { QuoteCard } from "@/components/job/quote-card";
import type { QuoteShippingSource } from "@/components/job/quote-shipping-rows";
import { SecretReveal } from "@/components/job/secret-reveal";
import { ShipmentsCard } from "@/components/job/shipments-card";
import { SignatureCard } from "@/components/job/signature-card";
import { TasksCard } from "@/components/job/tasks-card";
import { Timeline } from "@/components/job/timeline";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db/client";
import { INTAKE_MODE_OPTIONS } from "@/domain/intake";
import { romeDateKey } from "@/domain/rome-time";
import { parcelsForJob, returnsByCourier, SHIPMENT_DIRECTIONS, type ShipmentDirection } from "@/domain/shipping";
import { isTerminal } from "@/domain/status";
import { requireUser } from "@/lib/session";
import { getDeps } from "@/server/deps";
import { assignableUsers, linkCandidates, loadEditableJob } from "@/server/job-edit";
import { loadJobPage, type JobPageData } from "@/server/job-page";
import { getSettings } from "@/server/settings";

export const metadata: Metadata = { title: "Pratica · Dataflow CRM" };

/** A card with an h2. `regionId`: also a landmark region named by the title. */
function Section({ title, children, action, regionId }: { title: string; children: ReactNode; action?: ReactNode; regionId?: string }) {
  return (
    <Card {...(regionId ? { role: "region", "aria-labelledby": regionId } : {})}>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="font-semibold">
          <h2 id={regionId}>{title}</h2>
        </CardTitle>
        {action}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[11rem_1fr] sm:gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words whitespace-pre-wrap">{children}</dd>
    </div>
  );
}

function ProblemCard({ data }: { data: JobPageData }) {
  const { job } = data;
  const rd = job.workspace === "rd";
  const mode = INTAKE_MODE_OPTIONS.find((o) => o.key === job.intakeMode)?.label ?? job.intakeMode;
  return (
    <div className="space-y-3 text-sm">
      {job.symptoms.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {job.symptoms.map((s) => (
            <span key={s} className="rounded-full border px-2.5 py-0.5 text-xs">
              {s}
            </span>
          ))}
        </div>
      )}
      <p className="break-words whitespace-pre-wrap">{job.description}</p>
      <dl className="space-y-3 border-t pt-3">
        {rd && job.priorityData && <Row label="Dati prioritari">{job.priorityData}</Row>}
        {rd && job.destinationMedia && <Row label="Supporto di destinazione">{job.destinationMedia}</Row>}
        {rd && (
          <Row label="Password / cifratura">
            {job.hasSecret ? (
              <SecretReveal jobId={job.id} />
            ) : (
              <span className="text-muted-foreground">
                {isTerminal(job.status) ? "Cancellata alla chiusura della pratica" : "Non indicata"}
              </span>
            )}
          </Row>
        )}
        {job.accessories && <Row label="Accessori">{job.accessories}</Row>}
        {job.visualCondition && <Row label="Condizioni visive">{job.visualCondition}</Row>}
        <Row label="Ingresso">
          {mode}
          {job.tracking && <span className="ml-2 font-mono text-muted-foreground">{job.tracking}</span>}
        </Row>
      </dl>
    </div>
  );
}

/**
 * Job page. `?stampa=1` (intake "Salva e stampa") shows the print banner; `?firma=1` (intake
 * "Salva e firma") opens the on-screen signature dialog; `?spedizione=ritiro|ritorno` (intake
 * "Salva e richiedi ritiro", "Pronto" toast) opens the shipment sheet. The parameters are then
 * removed from the URL.
 */
export default async function PraticaPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const { id } = await params;
  const { stampa, firma, spedizione } = await searchParams;
  const data = loadJobPage(getDb(), id, getDeps().baseUrl);
  if (!data) notFound();
  const { job } = data;
  // Task 12b (I4): "Modifica pratica" and "Assegnatari", read-only once the job is closed
  const db = getDb();
  const closed = isTerminal(job.status);
  const editable = closed ? null : loadEditableJob(db, job.id);
  // "Spedizioni" (UX §5.1): shown when Paccofacile is configured or the job already has shipments
  const shippingConfigured = getDeps().shipping(db) !== null;
  const shipping = getSettings(db).shipping;
  const fromDevices = parcelsForJob(data.devices, shipping.parcelPresets);
  const pickupParcels = data.shipments.find((s) => s.direction === "ritiro" && s.status !== "annullata")?.parcels;
  const openShipment = SHIPMENT_DIRECTIONS.find((d) => d === spedizione) ?? null;
  // shipping rows of the quote dialog (UX §6.2): only prices charged to the customer reach the client
  const quoteShipping: QuoteShippingSource | null =
    shippingConfigured || data.shipments.length > 0
      ? {
          shipments: data.shipments.map((s) => ({
            id: s.id,
            direction: s.direction,
            status: s.status,
            carrier: s.carrier,
            customerPriceCents: s.customerPriceCents,
          })),
          byCourier: returnsByCourier(job.intakeMode, data.shipments),
          canEstimate: shippingConfigured && !closed,
          estimateMode: shipping.defaultPricing.ritorno,
        }
      : null;

  return (
    <JobEventsProvider
      job={{ id: job.id, code: job.code, workspace: job.workspace }}
      assigneeIds={data.assignees.map((a) => a.id)}
      users={data.users}
      meId={me.id}
    >
      <JobHeader
        data={data}
        returnByCourier={shippingConfigured && returnsByCourier(job.intakeMode, data.shipments)}
        quoteShipping={quoteShipping}
      />
      <PrintPrompt
        jobId={job.id}
        code={job.code}
        open={stampa === "1"}
        hasGeneratedCodes={data.devices.some((d) => d.serialGenerated)}
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="min-w-0 space-y-4">
          <Section title={data.devices.length > 1 ? `Dispositivi (${data.devices.length})` : "Dispositivo"}>
            <DevicesCard devices={data.devices} />
          </Section>
          <Section
            title="Problema"
            action={editable && <EditJobDialog job={editable} deviceType={data.devices[0]?.type ?? null} candidates={linkCandidates(db, job.id)} />}
          >
            <ProblemCard data={data} />
          </Section>

          <QuoteCard
            jobId={job.id}
            status={job.status}
            quote={data.quote}
            emailEnabled={data.emailEnabled}
            customerEmail={data.customer.email}
            shipping={quoteShipping}
          />

          {(shippingConfigured || data.shipments.length > 0) && (
            <ShipmentsCard
              jobId={job.id}
              jobStatus={job.status}
              intakeMode={job.intakeMode}
              dataRecovery={job.workspace === "rd"}
              closed={closed}
              configured={shippingConfigured}
              canEmail={!!data.customer.email}
              shipments={data.shipments}
              defaultParcels={{ ritiro: fromDevices, ritorno: pickupParcels?.length ? pickupParcels : fromDevices } satisfies Record<ShipmentDirection, unknown>}
              defaultPricing={{ ritiro: shipping.defaultPricing.ritiro, ritorno: shipping.defaultPricing.ritorno }}
              openOnLoad={openShipment}
              quote={data.quote}
              quoteShipping={quoteShipping}
              customerEmail={data.customer.email}
            />
          )}

          <Card>
            <CardContent>
              <PhotosCard jobId={job.id} code={job.code} photos={data.photos} />
            </CardContent>
          </Card>
          <Section title="Cronologia e note">
            <div className="space-y-6">
              <NoteComposer jobId={job.id} />
              <Timeline items={data.timeline} />
            </div>
          </Section>
        </div>

        <aside className="min-w-0 space-y-4">
          <Section title="Assegnatari">
            <AssigneesCard jobId={job.id} assignees={data.assignees} users={closed ? [] : assignableUsers(db)} closed={closed} />
          </Section>

          <Section title="Attività" regionId="attivita">
            <TasksCard
              jobId={job.id}
              tasks={data.tasks.map((t) => ({
                ...t,
                // author, assignee or admin (the server checks again)
                canAct: me.role === "admin" || t.createdById === me.id || t.assigneeId === me.id,
              }))}
              users={data.users}
              meId={me.id}
              today={romeDateKey(new Date())}
              closed={closed}
            />
          </Section>

          <Section title="Appuntamenti">
            <JobEventsList events={data.events} today={romeDateKey(new Date())} closed={closed} />
          </Section>

          <Section title="Documenti">
            <DocumentsCard jobId={job.id} customerEmail={data.customer.email} />
          </Section>

          <Section title="Firma">
            <SignatureCard
              jobId={job.id}
              code={job.code}
              signature={data.signature}
              signLink={data.signLink}
              customerName={data.customer.name}
              customerEmail={data.customer.email}
              closed={isTerminal(job.status)}
              autoOpen={firma === "1"}
              updatedAt={job.updatedAt.getTime()}
            />
          </Section>

          {(data.linked.length > 0 || job.workspace === "rd") && (
            <Section title="Pratiche collegate">
              <LinkedJobs jobId={job.id} workspace={job.workspace} linked={data.linked} />
            </Section>
          )}
        </aside>
      </div>
    </JobEventsProvider>
  );
}
