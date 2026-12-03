"use client";

import { useLinkStatus } from "next/link";
import { cn } from "@/lib/utils";

/**
 * Inside a nav <Link>: a brand bar that pulses while that navigation is pending (the server page
 * is being rendered). Feedback on slow connections without loading.tsx skeletons, whose Suspense
 * boundary React client-renders when a provider above it updates during hydration, leaving the
 * streamed server copy of the page in a hidden div. The short delay avoids a flash on fast loads.
 */
export function NavPending({ className }: { className?: string }) {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute h-0.5 rounded-full bg-brand opacity-0 transition-opacity",
        pending && "animate-pulse opacity-100 delay-150",
        className,
      )}
    />
  );
}
