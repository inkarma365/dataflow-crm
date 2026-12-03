"use client";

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
import { HISTORY_SENTINEL, setNavGuard } from "@/lib/nav-guard";

type Ask = { leave: () => void; fromBack: boolean };

const onSentinel = () => !!(window.history.state as Record<string, unknown> | null)?.[HISTORY_SENTINEL];

/**
 * While `dirty`, leaving the page asks first ("Resta" / "Esci senza salvare"):
 * - reload or closing the tab: the browser's own prompt (beforeunload);
 * - in-app links (sidebar, bottom bar, menus): caught in the capture phase, before Next's <Link>;
 * - the ⌘K palette and "Esci": through `guardedNavigate` (src/lib/nav-guard.ts);
 * - browser Back, Android Back, the iOS swipe: an extra history entry for this same URL sits on
 *   top while dirty, so Back only pops it (no navigation) and the dialog opens; "Resta" puts it back,
 *   "Esci senza salvare" goes back for real. It is removed again when the page is saved or reset.
 */
export function UnsavedGuard({
  dirty,
  title = "Modifiche non salvate",
  description = "Se esci ora, le modifiche di questa pagina andranno perse.",
}: {
  dirty: boolean;
  title?: string;
  description?: string;
}) {
  const router = useRouter();
  const [ask, setAsk] = useState<Ask | null>(null);
  const dirtyRef = useRef(dirty);
  /** Set while we move through history ourselves: those popstate events are not the user's Back. */
  const leavingRef = useRef(false);
  useEffect(() => {
    dirtyRef.current = dirty;
  }, [dirty]);

  useEffect(() => {
    /** Drops the Back sentinel (if it is on top), then runs `go`. */
    const leaveThen = (go: () => void) => {
      dirtyRef.current = false;
      leavingRef.current = true;
      if (!onSentinel()) return go();
      const after = () => {
        window.removeEventListener("popstate", after);
        go();
      };
      window.addEventListener("popstate", after);
      window.history.back();
    };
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
      const href = url.pathname + url.search + url.hash;
      setAsk({ leave: () => leaveThen(() => router.push(href)), fromBack: false });
    };
    const uninstall = setNavGuard((proceed) => {
      if (!dirtyRef.current) return false;
      setAsk({ leave: () => leaveThen(proceed), fromBack: false });
      return true;
    });
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      uninstall();
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [router]);

  useEffect(() => {
    if (!dirty) return;
    leavingRef.current = false;
    if (!onSentinel()) window.history.pushState({ ...window.history.state, [HISTORY_SENTINEL]: true }, "", window.location.href);
    const onPop = () => {
      if (leavingRef.current || onSentinel()) return;
      // the Back popped the sentinel: still on this page, with its state; ask
      setAsk({
        leave: () => {
          dirtyRef.current = false;
          leavingRef.current = true;
          window.history.back();
        },
        fromBack: true,
      });
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      // saved, reset or unmounted (e.g. "Fatto"): one Back must leave the page again
      if (!leavingRef.current && onSentinel()) {
        leavingRef.current = true;
        window.history.back();
      }
    };
  }, [dirty]);

  function stay() {
    if (ask?.fromBack && dirtyRef.current && !onSentinel()) {
      window.history.pushState({ ...window.history.state, [HISTORY_SENTINEL]: true }, "", window.location.href);
    }
    setAsk(null);
  }

  return (
    <AlertDialog open={ask !== null} onOpenChange={(o) => !o && stay()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 md:h-8">Resta</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            className="h-11 md:h-8"
            onClick={() => {
              const leave = ask?.leave;
              setAsk(null);
              leave?.();
            }}
          >
            Esci senza salvare
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
