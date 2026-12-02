"use client";

import { ErrorScreen } from "@/components/pwa/error-screen";

/** Errors inside the app shell: sidebar and bottom bar stay usable. */
export default function AppError({ error }: { error: unknown }) {
  return <ErrorScreen error={error} homeHref="/" />;
}
