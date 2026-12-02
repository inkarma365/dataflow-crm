"use client";

import { SerwistProvider } from "@serwist/turbopack/react";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { UpdateToast } from "./update-toast";

/** Customer pages: no service worker install (nor precache download) on customers' phones. */
const CUSTOMER_PAGES = /^\/(s|firma)\//;

/**
 * Classic registration: the esbuild bundle has no import/export, and a classic worker also runs
 * on browsers without module service worker support (Serwist's default is "module").
 */
const REGISTRATION: RegistrationOptions = { scope: "/", type: "classic" };

/**
 * Registers the service worker (/serwist/sw.js, scope "/") for the team app.
 * - `cacheOnNavigation` off: it would ask the SW to cache every visited page (customer data).
 * - `reloadOnOnline` off: an automatic reload could drop a half-filled form; /~offline reloads itself.
 */
export function PwaProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const disable = CUSTOMER_PAGES.test(pathname);
  return (
    <SerwistProvider
      swUrl="/serwist/sw.js"
      disable={disable}
      cacheOnNavigation={false}
      reloadOnOnline={false}
      options={REGISTRATION}
    >
      {children}
      <UpdateToast app={!disable} />
    </SerwistProvider>
  );
}
