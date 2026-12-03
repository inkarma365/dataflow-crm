import { Bell, CalendarClock, Flag, PackageCheck, Truck, type LucideIcon } from "lucide-react";
import type { Workspace } from "@/domain/catalog";
import type { EventKind } from "@/domain/calendar";

type Tone = Workspace | "none";
export const toneOf = (ws: Workspace | null): Tone => ws ?? "none";

/** Event surface: workspace colour as a left bar and a light tint; no workspace = neutral. */
export const EVENT_TONE: Record<Tone, string> = {
  rd: "border-l-ws-rd bg-ws-rd/10 hover:bg-ws-rd/18 dark:bg-ws-rd/16 dark:hover:bg-ws-rd/24",
  re: "border-l-ws-re bg-ws-re/14 hover:bg-ws-re/24 dark:bg-ws-re/14 dark:hover:bg-ws-re/22",
  none: "border-l-muted-foreground/45 bg-muted hover:bg-accent dark:bg-muted/70",
};

/** Opaque blocks (week grid): card background, workspace bar, tint layered inside. */
export const EVENT_BAR: Record<Tone, string> = {
  rd: "border-l-ws-rd",
  re: "border-l-ws-re",
  none: "border-l-muted-foreground/45",
};
export const EVENT_TINT: Record<Tone, string> = {
  rd: "bg-ws-rd/12 group-hover:bg-ws-rd/20 dark:bg-ws-rd/18",
  re: "bg-ws-re/16 group-hover:bg-ws-re/26 dark:bg-ws-re/16",
  none: "bg-muted group-hover:bg-accent",
};

export const EVENT_DOT: Record<Tone, string> = {
  rd: "bg-ws-rd",
  re: "bg-ws-re",
  none: "bg-muted-foreground/60",
};

export const KIND_ICON: Record<EventKind, LucideIcon> = {
  consegna: Truck,
  ritiro: PackageCheck,
  appuntamento: CalendarClock,
  scadenza: Flag,
  promemoria: Bell,
};
