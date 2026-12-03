"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { MAIN_NAV, isActivePath, type NavItem } from "./nav-items";
import { NavPending } from "./nav-pending";
import { NewIntakeFab } from "./new-intake-button";

function BarLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const active = isActivePath(pathname, item.href);
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-muted-foreground transition-colors",
        active && "text-foreground",
      )}
    >
      {active ? <span className="absolute top-0 h-0.5 w-8 rounded-full bg-brand" aria-hidden /> : <NavPending className="top-0 w-8" />}
      <item.icon className={cn("size-5", active && "text-brand")} />
      {item.shortLabel}
    </Link>
  );
}

/** Focused task screens with their own sticky action bar: no bottom bar there. */
const HIDDEN_ON = /^\/w\/[^/]+\/nuova$/;

/** Mobile bottom bar: Oggi, RD, [+], RE, Calendario. */
export function BottomNav() {
  const pathname = usePathname();
  const [oggi, rd, re, cal] = MAIN_NAV;
  if (HIDDEN_ON.test(pathname)) return null;
  return (
    <nav
      aria-label="Navigazione principale"
      className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
    >
      <BarLink item={oggi} pathname={pathname} />
      <BarLink item={rd} pathname={pathname} />
      <NewIntakeFab />
      <BarLink item={re} pathname={pathname} />
      <BarLink item={cal} pathname={pathname} />
    </nav>
  );
}
