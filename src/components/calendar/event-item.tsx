"use client";

import { WORKSPACES } from "@/domain/catalog";
import { EVENT_KIND_LABELS, eventTimeLabel } from "@/domain/calendar";
import { romeTime } from "@/domain/rome-time";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "@/server/events";
import { EVENT_TONE, KIND_ICON, toneOf } from "./event-style";

/** Accessible name: "Ritiro, RD-2026-0001, 10:00–10:30, Recupero dati". */
export function eventLabel(e: CalendarEvent): string {
  return [
    e.title,
    e.job && !e.title.includes(e.job.code) ? e.job.code : null,
    eventTimeLabel(e),
    e.workspace ? WORKSPACES[e.workspace].label : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/** One line in a month cell: start time + title. */
export function EventChip({ event: e, onOpen }: { event: CalendarEvent; onOpen: (e: CalendarEvent) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(e)}
      aria-label={eventLabel(e)}
      className={cn(
        "flex w-full min-w-0 items-center gap-1.5 rounded-sm border-l-[3px] px-1.5 py-0.5 text-left text-xs leading-5 transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        EVENT_TONE[toneOf(e.workspace)],
      )}
    >
      {!e.allDay && <span className="shrink-0 text-muted-foreground tabular-nums">{romeTime(e.startsAt)}</span>}
      <span className="truncate font-medium">{e.title}</span>
    </button>
  );
}

/** Agenda / day list row: time column, title, job and people. */
export function EventRow({ event: e, onOpen }: { event: CalendarEvent; onOpen: (e: CalendarEvent) => void }) {
  const Icon = KIND_ICON[e.kind];
  const time = eventTimeLabel(e);
  return (
    <button
      type="button"
      onClick={() => onOpen(e)}
      aria-label={eventLabel(e)}
      className={cn(
        "grid min-h-14 w-full grid-cols-[3.5rem_minmax(0,1fr)] items-start gap-3 rounded-lg border-l-4 px-3 py-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:grid-cols-[6.5rem_minmax(0,1fr)]",
        EVENT_TONE[toneOf(e.workspace)],
      )}
    >
      <span className="pt-px text-sm leading-5 tabular-nums">
        {e.allDay ? (
          <span className="text-muted-foreground">Tutto il giorno</span>
        ) : (
          <>
            <span className="block font-medium">{time.split("–")[0]}</span>
            {time.includes("–") && (
              <span className="block text-muted-foreground">
                <span className="sr-only">fino alle </span>
                {time.split("–")[1]}
              </span>
            )}
          </>
        )}
      </span>
      <span className="min-w-0 space-y-0.5">
        <span className="block truncate text-sm leading-5 font-medium">{e.title}</span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Icon className="size-3.5" aria-hidden />
            {EVENT_KIND_LABELS[e.kind]}
          </span>
          {e.job && (
            <span className="truncate">
              <span className="font-mono">{e.job.code}</span>
              {e.job.customer && ` · ${e.job.customer}`}
            </span>
          )}
          {e.assignees.length > 0 && <span className="truncate">{e.assignees.map((a) => a.name.split(" ")[0]).join(", ")}</span>}
        </span>
      </span>
    </button>
  );
}
