"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { justReloadedForUpdate, safeStorage, UPDATE_RELOAD_KEY } from "@/lib/pwa";

/**
 * "App aggiornata" toast when a new service worker takes control (it activates at once:
 * skipWaiting + clientsClaim). The first install also fires controllerchange (no controller →
 * controller): that one is ignored. "Ricarica" reloads once; a controller change right after our
 * own reload is not announced again (no reload loops).
 */
export function UpdateToast() {
  const reloading = useRef(false);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const sw = navigator.serviceWorker;
    let hadController = sw.controller !== null;

    const reload = () => {
      if (reloading.current) return;
      reloading.current = true;
      safeStorage.set(UPDATE_RELOAD_KEY, String(Date.now()), "session");
      window.location.reload();
    };

    const onControllerChange = () => {
      if (!hadController) {
        hadController = true; // first install, nothing to update
        return;
      }
      if (reloading.current) return;
      if (justReloadedForUpdate(safeStorage.get(UPDATE_RELOAD_KEY, "session"), Date.now())) return;
      toast("App aggiornata", {
        id: "sw-update",
        description: "Ricarica per usare la nuova versione di Dataflow.",
        duration: Infinity,
        action: { label: "Ricarica", onClick: reload },
      });
    };

    sw.addEventListener("controllerchange", onControllerChange);
    return () => sw.removeEventListener("controllerchange", onControllerChange);
  }, []);

  return null;
}
