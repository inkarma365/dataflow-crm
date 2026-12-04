import { ExternalLink } from "lucide-react";
import { ShipmentRoute } from "@/components/shipping/shipment-route";
import { Button } from "@/components/ui/button";
import { longDay, RANGE_IN_SENTENCE } from "@/domain/pickup-dates";
import type { DisplayStatus } from "@/domain/shipping";
import type { PublicShipment } from "@/server/public-job";

const ROUTE_STATUS: Record<PublicShipment["state"], DisplayStatus> = {
  prenotata: "etichetta_pronta",
  in_viaggio: "in_transito",
  consegnata: "consegnata",
};

const TITLE = { ritiro: "Ritiro del dispositivo", ritorno: "Spedizione verso di te" } as const;
const STATE_TEXT = { prenotata: "prenotata", in_viaggio: "in viaggio", consegnata: "consegnata" } as const;

const withCarrier = (carrier: string | null) => (carrier ? ` con ${carrier}` : "");

/** What is happening and what the customer has to do, in one or two sentences. */
function sentences(s: PublicShipment): string[] {
  const out: string[] = [];
  if (s.direction === "ritiro") {
    if (s.state === "consegnata") return ["Il pacco è arrivato in laboratorio."];
    if (s.state === "in_viaggio") out.push(`Il pacco è in viaggio verso di noi${withCarrier(s.carrier)}.`);
    else {
      const when = s.pickupDate ? `${longDay(s.pickupDate)}${s.pickupRange ? `, ${RANGE_IN_SENTENCE[s.pickupRange]}` : ""}` : null;
      out.push(when ? `Ritiro: ${when}${s.carrier ? `, con ${s.carrier}` : ""}.` : `Ritiro prenotato${withCarrier(s.carrier)}.`);
      out.push(
        s.labelByEmail === "inviata"
          ? "Prepara il pacco ben imbottito e attacca l'etichetta che ti abbiamo inviato via email."
          : s.labelByEmail === "in_arrivo"
            ? "Prepara il pacco ben imbottito: l'etichetta da attaccare ti arriva via email."
            : "Prepara il pacco ben imbottito.",
      );
    }
  } else {
    if (s.state === "consegnata") return ["Il dispositivo è stato consegnato."];
    if (s.state === "in_viaggio") out.push(`In viaggio verso di te${withCarrier(s.carrier)}.`);
    else out.push(`Il dispositivo parte${s.pickupDate ? ` ${longDay(s.pickupDate)}` : ""}${withCarrier(s.carrier)}.`);
  }
  if (s.expectedDelivery) out.push(`Consegna prevista: ${longDay(s.expectedDelivery)}.`);
  return out;
}

/** The status line of a job marked "pronto" once its return is booked, or null without one. */
export function returnHint(shipments: PublicShipment[]): string | null {
  const s = shipments.findLast((x) => x.direction === "ritorno");
  if (!s) return null;
  if (s.state === "consegnata") return "Il dispositivo è stato consegnato.";
  if (s.state === "in_viaggio") return `Il dispositivo è pronto ed è in viaggio verso di te${withCarrier(s.carrier)}.`;
  return `Il dispositivo è pronto e partirà${withCarrier(s.carrier)}${s.pickupDate ? ` ${longDay(s.pickupDate)}` : ""}.`;
}

/**
 * "Spedizione" on the customer page (UX §10.1). Only `PublicShipment`: no address, no cost, and no
 * label download (the link can be forwarded; the label goes by email).
 */
export function ShipmentPanel({ shipments, companyName, className }: { shipments: PublicShipment[]; companyName: string; className?: string }) {
  return (
    <section aria-labelledby="shipment-title" className={className}>
      <h2 id="shipment-title" className="text-base font-semibold">
        {shipments.length > 1 ? "Spedizioni" : "Spedizione"}
      </h2>
      <ul className="mt-4 divide-y">
        {shipments.map((s, i) => (
          <li key={i} className="grid gap-3 py-4 first:pt-0 last:pb-0">
            {shipments.length > 1 && <h3 className="text-sm font-medium">{TITLE[s.direction]}</h3>}
            <ShipmentRoute
              direction={s.direction}
              status={ROUTE_STATUS[s.state]}
              purchased
              ends={{ customer: "Tu", lab: companyName }}
              label={`${TITLE[s.direction]}: ${STATE_TEXT[s.state]}`}
            />
            <div className="space-y-1 text-sm leading-relaxed text-pretty">
              {sentences(s).map((t) => (
                <p key={t}>{t}</p>
              ))}
            </div>
            {s.tracking.length > 0 && (
              <ul className="grid gap-2">
                {s.tracking.map((t) => (
                  <li key={t.number} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span>
                      <span className="text-muted-foreground">Tracking </span>
                      <span className="font-mono break-all">{t.number}</span>
                    </span>
                    {t.url && (
                      <Button asChild variant="outline" className="h-11 md:h-9">
                        <a href={t.url} target="_blank" rel="noopener noreferrer">
                          <ExternalLink aria-hidden />
                          Segui la spedizione
                          <span className="sr-only">(si apre in una nuova scheda)</span>
                        </a>
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
