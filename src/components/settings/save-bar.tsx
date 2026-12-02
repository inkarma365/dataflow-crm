"use client";

import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";

/**
 * While `dirty`: the browser asks before reload/close, and in-app link clicks open
 * "Modifiche non salvate" (Resta / Esci senza salvare) instead of navigating.
 */
export function UnsavedGuard({ dirty }: { dirty: boolean }) {
  const router = useRouter();
  const [target, setTarget] = useState<string | null>(null);
  const dirtyRef = useRef(dirty);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    // capture phase on document: runs before Next's <Link> handler (React listens on the root)
    const onClick = (e: MouseEvent) => {
      if (!dirtyRef.current || e.defaultPrevented || e.button !== 0) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      e.preventDefault();
      e.stopPropagation();
      setTarget(url.pathname + url.search + url.hash);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  return (
    <AlertDialog open={target !== null} onOpenChange={(o) => !o && setTarget(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Modifiche non salvate</AlertDialogTitle>
          <AlertDialogDescription>Se esci ora, le modifiche di questa pagina andranno perse.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 md:h-8">Resta</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            className="h-11 md:h-8"
            onClick={() => {
              const t = target;
              dirtyRef.current = false;
              setTarget(null);
              if (t) router.push(t);
            }}
          >
            Esci senza salvare
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * The page's single "Salva": a bar stuck to the bottom of the viewport (above the mobile
 * bottom nav). Disabled when nothing changed; "Annulla modifiche" restores the saved values.
 */
export function SaveBar({
  dirty,
  pending,
  onSave,
  onReset,
  hint,
}: {
  dirty: boolean;
  pending: boolean;
  onSave: () => void;
  onReset: () => void;
  /** Overrides the status text (e.g. a validation problem). */
  hint?: string | null;
}) {
  const hydrated = useHydrated();
  return (
    <>
      <UnsavedGuard dirty={dirty} />
      <div
        data-hydrated={hydrated}
        className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 mt-6 md:bottom-4"
      >
        <div
          className={cn(
            "flex items-center gap-2 rounded-xl border bg-background/95 p-2 pl-4 shadow-lg backdrop-blur transition-colors",
            dirty && "border-brand/40",
          )}
        >
          <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground" role="status">
            {hint ?? (dirty ? "Modifiche non salvate" : "Nessuna modifica da salvare")}
          </p>
          {dirty && (
            <Button type="button" variant="ghost" className="h-11 md:h-8" onClick={onReset} disabled={pending}>
              Annulla
            </Button>
          )}
          <Button type="button" className="h-11 min-w-24 md:h-8" onClick={onSave} disabled={!hydrated || !dirty || pending}>
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            Salva
          </Button>
        </div>
      </div>
    </>
  );
}
