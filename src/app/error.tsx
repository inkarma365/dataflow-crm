"use client";

import { usePathname } from "next/navigation";
import { ErrorScreen } from "@/components/pwa/error-screen";

/** Errors below the root layout (login, offline, customer pages). Customers get no link to the CRM. */
export default function RootSegmentError({ error }: { error: unknown }) {
  const pathname = usePathname();
  const customer = /^\/(s|firma)\//.test(pathname);
  return (
    <main className="flex flex-1">
      <ErrorScreen error={error} homeHref={customer ? null : "/"} />
    </main>
  );
}
