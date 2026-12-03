"use client";

import { CheckCheck, ChevronRight, Hourglass, Pin } from "lucide-react";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";
import { KIND_ICON, EVENT_TONE, toneOf } from "@/components/calendar/event-style";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { eventTimeLabel } from "@/domain/calendar";
import type { Ranked, TodoJob, TodoTask } from "@/domain/priority";
import { romeDateKey } from "@/domain/rome-time";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";
import type { CalendarEvent } from "@/server/events";
import type { PinPlace } from "./row-menu";
import { TodoRowJob } from "./todo-row-job";
import { TodoRowTask } from "./todo-row-task";

export type TodoListData = {
  todayEvents: CalendarEvent[];
  pinned: Ranked[];
  todo: Ranked[];
  waiting: Ranked[];
};

function Section({
  title,
  icon,
  count,
  children,
  className,
}: {
  title: string;
  icon?: ReactNode;
  count?: number;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("space-y-2", className)}>
      <div className="flex items-center gap-2 px-1">
        {icon}
        <h2 id={id} className="text-sm font-semibold tracking-tight">
          {title}
        </h2>
        {count !== undefined && count > 0 && (
          <span className="rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground tabular-nums" aria-hidden>
            {count}
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

const LIST = "divide-y overflow-hidden rounded-xl border bg-card shadow-xs";

function Row({ item, pin, waiting }: { item: Ranked; pin: PinPlace | null; waiting?: boolean }) {
  return item.kind === "job" ? (
    <TodoRowJob item={item as Ranked<TodoJob>} pin={pin} waiting={waiting} />
  ) : (
    <TodoRowTask item={item as Ranked<TodoTask>} pin={pin} />
  );
}

/** Today's appointments: compact rows to the job (or the calendar day). */
function TodayEvents({ events }: { events: CalendarEvent[] }) {
  return (
    <ul className="space-y-1.5">
      {events.map((e) => {
        const Icon = KIND_ICON[e.kind];
        return (
          <li key={e.id}>
            <Link
              href={e.job ? `/pratiche/${e.job.id}` : `/calendario?d=${romeDateKey(e.startsAt)}`}
              className={cn(
                "flex min-h-12 items-center gap-3 rounded-lg border-l-4 px-3 py-2 text-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                EVENT_TONE[toneOf(e.workspace)],
              )}
            >
              <span className="w-12 shrink-0 font-medium tabular-nums">{e.allDay ? "Giorno" : eventTimeLabel(e).split("–")[0]}</span>
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium">{e.title}</span>
                {e.job && !e.title.includes(e.job.code) && <span className="font-mono text-muted-foreground"> · {e.job.code}</span>}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Empty({ pinned }: { pinned: boolean }) {
  if (pinned) {
    return <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">Il resto è fatto: restano solo le voci in cima.</p>;
  }
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
      <span className="flex size-12 items-center justify-center rounded-full bg-brand/12 text-brand">
        <CheckCheck className="size-6" aria-hidden />
      </span>
      <p className="font-medium">Niente da fare: ottimo lavoro</p>
      <p className="max-w-xs text-sm text-muted-foreground">
        Qui compaiono le pratiche assegnate a te e le tue attività, in ordine di priorità.
      </p>
    </div>
  );
}

/** Home "Da fare": Appuntamenti, In cima (pinned, user order), Da fare (by priority), In attesa del cliente. */
export function TodoList({ data }: { data: TodoListData }) {
  const hydrated = useHydrated();
  const [waitingOpen, setWaitingOpen] = useState(false);
  const waitingId = useId();
  const { pinned, todo, waiting, todayEvents } = data;
  return (
    <div className="space-y-6" data-hydrated={hydrated}>
      {todayEvents.length > 0 && (
        <Section title="Appuntamenti" count={todayEvents.length}>
          <TodayEvents events={todayEvents} />
        </Section>
      )}

      {pinned.length > 0 && (
        <Section title="In cima" icon={<Pin className="size-4 text-brand" aria-hidden />} count={pinned.length}>
          <ul className={LIST}>
            {pinned.map((item, i) => (
              <Row
                key={`${item.kind}:${item.id}`}
                item={item}
                pin={{ pinId: item.pinId!, first: i === 0, last: i === pinned.length - 1 }}
              />
            ))}
          </ul>
        </Section>
      )}

      <Section title="Da fare" count={todo.length}>
        {todo.length === 0 ? (
          <Empty pinned={pinned.length > 0} />
        ) : (
          <ul className={LIST}>
            {todo.map((item) => (
              <Row key={`${item.kind}:${item.id}`} item={item} pin={null} />
            ))}
          </ul>
        )}
      </Section>

      {waiting.length > 0 && (
        <section aria-labelledby={waitingId}>
          <Collapsible open={waitingOpen} onOpenChange={setWaitingOpen} className="space-y-2">
            <h2 id={waitingId} className="text-sm font-semibold tracking-tight">
              <CollapsibleTrigger className="-mx-1 flex min-h-11 w-full items-center gap-2 rounded-md px-1 text-left hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:min-h-8">
                <Hourglass className="size-4 text-muted-foreground" aria-hidden />
                In attesa del cliente ({waiting.length})
                <ChevronRight className={cn("ml-auto size-4 text-muted-foreground transition-transform", waitingOpen && "rotate-90")} aria-hidden />
              </CollapsibleTrigger>
            </h2>
            <CollapsibleContent>
              <ul className={LIST}>
                {waiting.map((item) => (
                  <Row key={item.id} item={item} pin={null} waiting />
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        </section>
      )}
    </div>
  );
}
