"use client";

import { usePathname } from "next/navigation";
import { ErrorScreen } from "@/components/pwa/error-screen";
import "./globals.css";

/** Last resort (the root layout itself failed): replaces <html>, so it brings its own styles. */
export default function GlobalError({ error }: { error: unknown }) {
  const customer = /^\/(s|firma)\//.test(usePathname() ?? "");
  return (
    <html lang="it" className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-background text-foreground">
        <title>Errore · Dataflow CRM</title>
        <main className="flex flex-1">
          <ErrorScreen error={error} homeHref={customer ? null : "/"} />
        </main>
      </body>
    </html>
  );
}
