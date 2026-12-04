import { Search, Truck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/shell/page-header";
import { CreditBox } from "@/components/shipping/credit-box";
import { MonthSummaryCard } from "@/components/shipping/month-summary";
import { ShipmentsList } from "@/components/shipping/shipments-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getDb } from "@/db/client";
import { addMonthsKey, romeDateKey } from "@/domain/rome-time";
import { parseMonth, parseShipmentTab, SHIPMENT_TAB_LABELS, SHIPMENT_TABS, type ShipmentTab } from "@/domain/shipment-list";
import { requireUser } from "@/lib/session";
import { cn } from "@/lib/utils";
import { getDeps } from "@/server/deps";
import { getSettings } from "@/server/settings";
import { averageCost, hasShipments, listShipments, monthSummary } from "@/server/shipment-list";

export const metadata: Metadata = { title: "Spedizioni · Dataflow CRM" };

const EMPTY: Record<ShipmentTab, string> = {
  "da-fare": "Niente da preparare. Le nuove spedizioni compaiono qui.",
  "in-viaggio": "Nessun pacco in viaggio.",
  problemi: "Nessun problema.",
  tutte: "Nessuna spedizione. Si richiedono dalla pratica, scegliendo Ingresso: Corriere.",
};

const monthTitle = new Intl.DateTimeFormat("it-IT", { month: "long", year: "numeric", timeZone: "UTC" });

/** `/spedizioni?tab=…&q=…&mese=…&pagina=…`, defaults left out. */
function href(p: { tab: ShipmentTab; q: string; month: string; thisMonth: string; page?: number }): string {
  const sp = new URLSearchParams();
  if (p.tab !== "da-fare") sp.set("tab", p.tab);
  if (p.q) sp.set("q", p.q);
  if (p.month !== p.thisMonth) sp.set("mese", p.month);
  if (p.page && p.page > 1) sp.set("pagina", String(p.page));
  const s = sp.toString();
  return s ? `/spedizioni?${s}` : "/spedizioni";
}

function NotConfigured({ admin }: { admin: boolean }) {
  return (
    <>
      <PageHeader title="Spedizioni" />
      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
        <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <Truck className="size-6" aria-hidden />
        </span>
        <p className="font-medium">Spedizioni non configurate</p>
        <p className="max-w-xs text-sm text-muted-foreground">Chiedi a un amministratore di collegare Paccofacile.</p>
        {admin && (
          <Button asChild className="mt-2 h-11 md:h-9">
            <Link href="/impostazioni/spedizioni">Configura</Link>
          </Button>
        )}
      </div>
    </>
  );
}

/** Every shipment of every job (UX §5.6), the month's costs and the Paccofacile credit. */
export default async function SpedizioniPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const sp = await searchParams;
  const db = getDb();
  const now = new Date();
  const configured = getDeps().shipping(db) !== null;
  const environment = getSettings(db).shipping.environment;
  if (!configured && !hasShipments(db)) return <NotConfigured admin={me.role === "admin"} />;
  const tab = parseShipmentTab(sp.tab);
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const thisMonth = romeDateKey(now).slice(0, 7);
  const asked = parseMonth(sp.mese);
  const month = asked && asked <= thisMonth ? asked : thisMonth;
  const list = listShipments(db, { tab, q, page: Number(sp.pagina) || 1 }, now);

  const at = { tab, q, month, thisMonth };
  const shift = (n: number) => addMonthsKey(`${month}-01`, n).slice(0, 7);

  return (
    <>
      <PageHeader title="Spedizioni" description={environment === "sandbox" ? "Ambiente di prova: costi e credito non sono reali." : undefined} />

      <div className="mb-5 grid gap-3 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <MonthSummaryCard
          title={monthTitle.format(new Date(`${month}-01T12:00:00Z`))}
          summary={monthSummary(db, month, environment)}
          prevHref={href({ ...at, month: shift(-1) })}
          nextHref={month < thisMonth ? href({ ...at, month: shift(1) }) : null}
          csvHref={`/api/spedizioni/export?mese=${month}`}
        />
        {configured && <CreditBox average={averageCost(db, environment)} />}
      </div>

      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <nav aria-label="Elenco spedizioni" className="-mx-4 flex gap-1 overflow-x-auto px-4 md:mx-0 md:px-0">
          {SHIPMENT_TABS.map((t) => (
            <Link
              key={t}
              href={href({ ...at, tab: t })}
              scroll={false}
              aria-current={t === tab ? "page" : undefined}
              className={cn(
                "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm transition-colors md:h-8 md:px-3",
                t === tab ? "border-brand bg-brand/10 font-semibold" : "bg-card text-muted-foreground hover:bg-muted",
              )}
            >
              {SHIPMENT_TAB_LABELS[t]}
              {t !== "tutte" && list.counts[t] > 0 && (
                <span className={cn("tabular-nums", t === "problemi" && "font-semibold text-rose-700 dark:text-rose-300")}>{list.counts[t]}</span>
              )}
            </Link>
          ))}
        </nav>
        <form role="search" action="/spedizioni" className="flex gap-2 md:w-72">
          {tab !== "da-fare" && <input type="hidden" name="tab" value={tab} />}
          {month !== thisMonth && <input type="hidden" name="mese" value={month} />}
          <Input
            key={q}
            name="q"
            type="search"
            defaultValue={q}
            aria-label="Cerca spedizioni"
            placeholder="Cerca codice, cliente, tracking"
            className="h-11 md:h-9"
            autoComplete="off"
            enterKeyHint="search"
          />
          <Button type="submit" variant="outline" size="icon" className="size-11 shrink-0 md:size-9" aria-label="Cerca">
            <Search aria-hidden />
          </Button>
        </form>
      </div>

      {q && (
        <p className="mb-3 text-sm text-muted-foreground">
          Risultati per «{q}» ·{" "}
          <Link href={href({ ...at, q: "" })} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline md:min-h-0">
            mostra tutte
          </Link>
        </p>
      )}

      <ShipmentsList rows={list.rows} tab={tab} live={environment === "live"} empty={q ? "Nessuna spedizione trovata." : EMPTY[tab]} now={now} />

      {list.pages > 1 && (
        <nav aria-label="Pagine" className="mt-4 flex items-center justify-between gap-2 text-sm">
          {list.page > 1 ? (
            <Button asChild variant="outline" className="h-11 md:h-9">
              <Link href={href({ ...at, page: list.page - 1 })}>Più recenti</Link>
            </Button>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground tabular-nums">
            Pagina {list.page} di {list.pages}
          </span>
          {list.page < list.pages ? (
            <Button asChild variant="outline" className="h-11 md:h-9">
              <Link href={href({ ...at, page: list.page + 1 })}>Precedenti</Link>
            </Button>
          ) : (
            <span />
          )}
        </nav>
      )}
    </>
  );
}
