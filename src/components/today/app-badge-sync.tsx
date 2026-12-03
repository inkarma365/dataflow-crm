"use client";

import { useEffect } from "react";
import { setBadge } from "@/lib/app-badge";

/** Keeps the app icon badge in step with the home list (cleared at 0; no-op where unsupported). */
export function AppBadgeSync({ count }: { count: number }) {
  useEffect(() => {
    void setBadge(count);
  }, [count]);
  return null;
}
