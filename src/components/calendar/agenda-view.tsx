"use client";

import { CalendarPlus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { addDaysKey } from "@/domain/rome-time";
import { dayLabel } from "@/domain/calendar";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "@/server/events";
import { EventRow } from "./event-item";

/** One day of the list: heading with "+" (new event that day) and its events. */
export function AgendaDay({
  dayKey,
  today,
  events,
  onCreate,
  onOpen,
  headingLevel = 3,
}: {
  dayKey: string;
  today: string;
  events: CalendarEvent[];
  onCreate: (date: string) => void;
  onOpen: (e: CalendarEvent) => void;
  headingLevel?: 2 | 3;
}) {
  const H = headingLevel === 2 ? "h2" : "h3";
  const rel = dayKey === today ? "Oggi" : dayKey === addDaysKey(today, 1) ? "Domani" : null;
  return (
    <section aria-labelledby={`agenda-${dayKey}`} data-day={dayKey} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <H id={`agenda-${dayKey}`} className="flex min-w-0 items-baseline gap-2 text-sm">
          {rel && (
            <span className={cn("font-semibold", rel === "Oggi" ? "text-brand" : "text-foreground")}>{rel}</span>
          )}
          <span className={cn("truncate first-letter:uppercase", rel ? "text-muted-foreground" : "font-semibold")}>
            {dayLabel(dayKey)}
          </span>
        </H>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 shrink-0 text-muted-foreground md:size-8"
          aria-label={`Nuovo appuntamento ${dayLabel(dayKey, "EEEE d MMMM")}`}
          onClick={() => onCreate(dayKey)}
        >
          <Plus aria-hidden />
        </Button>
      </div>
      {events.length > 0 ? (
        <ul className="space-y-1.5">
          {events.map((e) => (
            <li key={e.id}>
              <EventRow event={e} onOpen={onOpen} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed px-3 py-3 text-sm text-muted-foreground">Nessun appuntamento</p>
      )}
    </section>
  );
}

/** Agenda: the days of the range that have events (today always), as a list. */
export function AgendaView({
  startKey,
  endKey,
  today,
  byDay,
  onCreate,
  onOpen,
}: {
  startKey: string;
  endKey: string;
  today: string;
  byDay: Map<string, CalendarEvent[]>;
  onCreate: (date: string) => void;
  onOpen: (e: CalendarEvent) => void;
}) {
  const keys = [...byDay.keys()];
  if (today >= startKey && today < endKey && !byDay.has(today)) keys.push(today);
  keys.sort();
  if (keys.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-12 text-center">
        <CalendarPlus className="size-8 text-muted-foreground" aria-hidden />
        <p className="text-sm text-muted-foreground">
          Nessun appuntamento dal {dayLabel(startKey, "d MMMM")} al {dayLabel(addDaysKey(endKey, -1), "d MMMM")}.
        </p>
        <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => onCreate(startKey)}>
          <Plus aria-hidden />
          Nuovo appuntamento
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-6" data-testid="agenda">
      {keys.map((k) => (
        <AgendaDay key={k} dayKey={k} today={today} events={byDay.get(k) ?? []} onCreate={onCreate} onOpen={onOpen} />
      ))}
    </div>
  );
}
