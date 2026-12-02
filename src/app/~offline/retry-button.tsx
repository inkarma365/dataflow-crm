"use client";

import { RotateCw } from "lucide-react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

/** "Riprova" reloads the page the user asked for; it also reloads by itself once back online. */
export function RetryButton() {
  useEffect(() => {
    const reload = () => window.location.reload();
    window.addEventListener("online", reload);
    return () => window.removeEventListener("online", reload);
  }, []);
  return (
    <Button className="mt-6 min-h-11 px-5" onClick={() => window.location.reload()}>
      <RotateCw aria-hidden />
      Riprova
    </Button>
  );
}
