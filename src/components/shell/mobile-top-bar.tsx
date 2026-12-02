"use client";

import { Database } from "lucide-react";
import Link from "next/link";
import type { ShellUser } from "./nav-items";
import { SearchIconButton } from "./search-command";
import { UserAvatar, UserMenu } from "./user-menu";

/** Compact mobile top bar: app name, search and user menu (Clienti, Impostazioni, tema, Esci). */
export function MobileTopBar({ user }: { user: ShellUser }) {
  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b bg-background/95 px-4 pt-[env(safe-area-inset-top)] backdrop-blur md:hidden">
      <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
        <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Database className="size-3.5" />
        </span>
        Dataflow
      </Link>
      <div className="-mr-1 flex items-center gap-1">
        <SearchIconButton />
        <UserMenu
          user={user}
          withNav
          trigger={
            <button type="button" aria-label="Menu utente" className="flex size-11 items-center justify-center rounded-full">
              <UserAvatar name={user.name} className="size-9" />
            </button>
          }
        />
      </div>
    </header>
  );
}
