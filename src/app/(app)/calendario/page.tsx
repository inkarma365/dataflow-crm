import type { Metadata } from "next";
import { CalendarView } from "@/components/calendar/calendar-view";
import { getDb } from "@/db/client";
import { parseCalendarParams, viewRange } from "@/domain/calendar";
import { romeDateKey } from "@/domain/rome-time";
import { requireUser } from "@/lib/session";
import { listEvents } from "@/server/events";
import { listUsers } from "@/server/job-list";

export const metadata: Metadata = { title: "Calendario · Dataflow CRM" };

/**
 * Unified calendar. `?vista=mese|settimana|agenda` (none: Agenda on phones, Month on desktop),
 * `?d=YYYY-MM-DD` (default today, Europe/Rome), `?filtro=tutti|miei|rd|re`.
 */
export default async function CalendarioPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const today = romeDateKey(new Date());
  const { view, date, filter } = parseCalendarParams(await searchParams, today);
  const db = getDb();

  // automatic view: load what both the phone Agenda and the desktop Month show
  const ranges = view ? [viewRange(view, date)] : [viewRange("agenda", date), viewRange("mese", date)];
  const from = new Date(Math.min(...ranges.map((r) => r.from.getTime())));
  const to = new Date(Math.max(...ranges.map((r) => r.to.getTime())));
  const events = listEvents(db, {
    from,
    to,
    workspace: filter === "rd" || filter === "re" ? filter : undefined,
    userId: filter === "miei" ? me.id : undefined,
  });

  return (
    <CalendarView
      view={view}
      date={date}
      today={today}
      filter={filter}
      events={events}
      users={listUsers(db)}
      meId={me.id}
    />
  );
}
