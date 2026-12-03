import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";

/** Shown by the route `loading.tsx` files while the server renders the next page. */
function Loading({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div role="status" aria-busy="true" className={wide ? "w-full" : "mx-auto w-full max-w-3xl"}>
      <span className="sr-only">Caricamento…</span>
      <div aria-hidden>{children}</div>
    </div>
  );
}

function Title({ withAction = false }: { withAction?: boolean }) {
  return (
    <div className="mb-6 flex items-start justify-between gap-4">
      <div className="space-y-2">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-4 w-56" />
      </div>
      {withAction && <Skeleton className="h-11 w-28 md:h-9" />}
    </div>
  );
}

function Rows({ n = 6 }: { n?: number }) {
  return (
    <div className="divide-y rounded-lg border">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="space-y-2 px-3 py-3">
          <div className="flex items-center gap-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="ml-auto h-4 w-10" />
          </div>
          <Skeleton className="h-4 w-3/5" />
          <Skeleton className="h-3.5 w-2/5" />
        </div>
      ))}
    </div>
  );
}

/** Lists: Oggi, workspaces, clienti, impostazioni. */
export function ListSkeleton() {
  return (
    <Loading wide>
      <Title withAction />
      <div className="mb-4 flex gap-2">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-11 w-24 rounded-full md:h-8" />
        ))}
      </div>
      <Rows />
    </Loading>
  );
}

function CardBlock({ lines = 3 }: { lines?: number }) {
  return (
    <div className="space-y-3 rounded-xl border p-4">
      <Skeleton className="h-5 w-32" />
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className="h-4" style={{ width: `${90 - i * 15}%` }} />
      ))}
    </div>
  );
}

export function JobSkeleton() {
  return (
    <Loading wide>
      <div className="mb-6 space-y-3">
        <Skeleton className="h-4 w-28" />
        <div className="flex items-center gap-3">
          <Skeleton className="h-8 w-44" />
          <Skeleton className="h-6 w-24 rounded-full" />
        </div>
        <Skeleton className="h-4 w-64" />
        <div className="flex gap-2">
          <Skeleton className="h-11 flex-1 sm:w-36 sm:flex-none md:h-9" />
          <Skeleton className="h-11 w-32 md:h-9" />
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-4">
          <CardBlock />
          <CardBlock lines={4} />
          <CardBlock lines={2} />
        </div>
        <div className="space-y-4">
          <CardBlock lines={2} />
          <CardBlock lines={2} />
        </div>
      </div>
    </Loading>
  );
}

export function CalendarSkeleton() {
  return (
    <Loading wide>
      <Title withAction />
      <div className="mb-5 flex gap-2">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-11 w-24 md:h-7" />
        ))}
      </div>
      <Rows n={5} />
    </Loading>
  );
}

export function FormSkeleton() {
  return (
    <Loading>
      <Title />
      <div className="space-y-4">
        <CardBlock lines={2} />
        <CardBlock lines={3} />
        <CardBlock lines={3} />
      </div>
    </Loading>
  );
}
