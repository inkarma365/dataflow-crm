"use client";

import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { FilterChips } from "@/components/job/list-filters";
import { Button } from "@/components/ui/button";
import {
  dayLabel,
  groupByDay,
  shiftKey,
  viewRange,
  type CalFilter,
  type CalView,
} from "@/domain/calendar";
import { addDaysKey, monthStartKey, romeTime } from "@/domain/rome-time";
import { useHydrated } from "@/hooks/use-hydrated";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "@/server/events";
import { AgendaView } from "./agenda-view";
import { draftFromEvent, EventDialog, newDraft, type CalendarUser, type EventDraft } from "./event-dialog";
import { MonthView } from "./month-view";
import { WeekView } from "./week-view";

const VIEW_LABEL: Record<CalView, string> = { mese: "Mese", settimana: "Settimana", agenda: "Agenda" };
const NAV_LABEL: Record<CalView, [string, string]> = {
  mese: ["Mese precedente", "Mese successivo"],
  settimana: ["Settimana precedente", "Settimana successiva"],
  agenda: ["Giorni precedenti", "Giorni successivi"],
};
const FILTERS: { key: CalFilter; label: string; dot?: string }[] = [
  { key: "tutti", label: "Tutti" },
  { key: "miei", label: "Solo miei" },
  { key: "rd", label: "RD", dot: "bg-ws-rd" },
  { key: "re", label: "RE", dot: "bg-ws-re" },
];

/** "30 nov – 6 dic 2026", "2 – 15 dic 2026", "dicembre 2026". */
function periodTitle(view: CalView, date: string): string {
  if (view === "mese") return dayLabel(monthStartKey(date), "LLLL yyyy");
  const { startKey, endKey } = viewRange(view, date);
  const last = addDaysKey(endKey, -1);
  if (startKey.slice(0, 4) !== last.slice(0, 4)) return `${dayLabel(startKey, "d MMM yyyy")} – ${dayLabel(last, "d MMM yyyy")}`;
  if (startKey.slice(0, 7) !== last.slice(0, 7)) return `${dayLabel(startKey, "d MMM")} – ${dayLabel(last, "d MMM yyyy")}`;
  return `${dayLabel(startKey, "d")} – ${dayLabel(last, "d MMM yyyy")}`;
}

type State = { view: CalView | null; date: string; filter: CalFilter };

function buildHref(s: State): string {
  const q = new URLSearchParams();
  if (s.view) q.set("vista", s.view);
  if (s.date) q.set("d", s.date);
  if (s.filter !== "tutti") q.set("filtro", s.filter);
  const str = q.toString();
  return `/calendario${str ? `?${str}` : ""}`;
}

/**
 * The calendar page body. View, date and filter live in the URL (`?vista=&d=&filtro=`). Without
 * `vista` the view is automatic: Agenda below md, Month from md (both rendered, CSS picks one, so
 * there is no layout jump on load).
 */
export function CalendarView({
  view,
  date,
  today,
  filter,
  events,
  users,
  meId,
}: State & { today: string; events: CalendarEvent[]; users: CalendarUser[]; meId: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const isMobile = useIsMobile();
  const [dialog, setDialog] = useState<{ open: boolean; draft: EventDraft | null }>({ open: false, draft: null });
  const state: State = { view, date, filter };
  const dateParam = date === today ? "" : date;
  const href = (patch: Partial<State>) => buildHref({ ...state, date: dateParam, ...patch });

  function openCreate(d: string, time?: string) {
    const draft = newDraft({ date: d, time, today, nowTime: romeTime(new Date()), assigneeIds: [meId] });
    setDialog({ open: true, draft });
  }
  const openEdit = (e: CalendarEvent) => setDialog({ open: true, draft: draftFromEvent(e) });

  function onSaved(d: string) {
    const shown = view ?? (isMobile ? "agenda" : "mese");
    const r = viewRange(shown, date);
    if (d < r.startKey || d >= r.endKey) router.push(href({ date: d }), { scroll: false });
  }

  const body = (v: CalView, auto: boolean) => {
    const r = viewRange(v, date);
    const byDay = groupByDay(events, r.startKey, r.endKey);
    const titleId = `cal-title-${v}`;
    const [prevLabel, nextLabel] = NAV_LABEL[v];
    const navView = auto ? null : v;
    return (
      <>
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-3">
          <h2 id={titleId} className="order-1 min-w-0 flex-1 text-lg font-semibold first-letter:uppercase md:order-2 md:flex-none">
            {periodTitle(v, date)}
          </h2>
          <div className="order-2 flex items-center gap-1 md:order-1">
            <Button asChild variant="outline" size="icon" className="size-11 md:size-9">
              <Link href={href({ view: navView, date: shiftKey(v, date, -1) })} scroll={false} aria-label={prevLabel}>
                <ChevronLeft aria-hidden />
              </Link>
            </Button>
            <Button asChild variant="outline" className="h-11 md:h-9">
              <Link href={href({ view: navView, date: "" })} scroll={false}>
                Oggi
              </Link>
            </Button>
            <Button asChild variant="outline" size="icon" className="size-11 md:size-9">
              <Link href={href({ view: navView, date: shiftKey(v, date, 1) })} scroll={false} aria-label={nextLabel}>
                <ChevronRight aria-hidden />
              </Link>
            </Button>
          </div>
          <nav aria-label="Vista" className="order-3 w-full md:ml-auto md:w-auto">
            <ul className="grid grid-cols-3 rounded-lg bg-muted p-1">
              {(["mese", "settimana", "agenda"] as const).map((k) => (
                <li key={k}>
                  <Link
                    href={href({ view: k })}
                    scroll={false}
                    aria-current={k === v ? "page" : undefined}
                    className={cn(
                      "flex h-9 items-center justify-center rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground md:h-7",
                      k === v && "bg-background text-foreground shadow-sm",
                    )}
                  >
                    {VIEW_LABEL[k]}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        {v === "mese" && (
          <MonthView
            key={date.slice(0, 7)}
            date={date}
            today={today}
            byDay={byDay}
            labelledBy={titleId}
            onCreate={openCreate}
            onOpen={openEdit}
            moreHref={(k) => href({ view: "agenda", date: k })}
          />
        )}
        {v === "settimana" && (
          <WeekView
            days={Array.from({ length: 7 }, (_, i) => addDaysKey(r.startKey, i))}
            today={today}
            events={events}
            onCreate={openCreate}
            onOpen={openEdit}
          />
        )}
        {v === "agenda" && (
          <AgendaView startKey={r.startKey} endKey={r.endKey} today={today} byDay={byDay} onCreate={openCreate} onOpen={openEdit} />
        )}
      </>
    );
  };

  return (
    <div data-hydrated={hydrated}>
      <div className="mb-5 flex items-start justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Calendario</h1>
        <Button
          type="button"
          className="h-11 md:h-9"
          aria-label="Nuovo appuntamento"
          onClick={() => openCreate(date)}
          disabled={!hydrated}
        >
          <Plus aria-hidden />
          Nuovo
          <span className="-ml-0.5 hidden md:inline">appuntamento</span>
        </Button>
      </div>
      <div className="mb-5">
        <FilterChips
          label="Filtro"
          options={FILTERS.map((f) => ({ href: href({ filter: f.key }), label: f.label, active: f.key === filter, dot: f.dot }))}
        />
      </div>
      {view ? (
        body(view, false)
      ) : (
        <>
          <div className="md:hidden">{body("agenda", true)}</div>
          <div className="hidden md:block">{body("mese", true)}</div>
        </>
      )}
      <EventDialog
        open={dialog.open}
        onOpenChange={(open) => setDialog((d) => ({ ...d, open }))}
        draft={dialog.draft}
        users={users}
        onSaved={onSaved}
      />
    </div>
  );
}
