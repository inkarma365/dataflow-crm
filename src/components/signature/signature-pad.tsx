"use client";

import { Eraser } from "lucide-react";
import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import SignaturePad from "signature_pad";
import { Button } from "@/components/ui/button";
import { exportSignaturePng } from "@/lib/signature-export";
import { cn } from "@/lib/utils";

export type SignaturePadHandle = {
  clear(): void;
  isEmpty(): boolean;
  /** Trimmed, scaled PNG data URL (well under 300 KB), or null when nothing is drawn. */
  toPng(): string | null;
};

/**
 * Full-width signature pad (signature_pad, pure JS). The canvas backing store follows the CSS
 * size × devicePixelRatio (sharp on phones); when the box changes size (window resize, rotation,
 * dialog animation) the strokes are kept and rescaled. `touch-action: none`: the page does not
 * scroll while signing. Keyboard users reach "Cancella" and the caller's buttons; the canvas is
 * labelled for assistive technologies.
 */
export function SignaturePadField({
  ref,
  onEmptyChange,
  disabled = false,
  hint = "Firma nel riquadro con il dito, la penna o il mouse",
  className,
}: {
  ref?: Ref<SignaturePadHandle>;
  onEmptyChange?: (empty: boolean) => void;
  disabled?: boolean;
  hint?: string;
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const padRef = useRef<SignaturePad | null>(null);
  /**
   * The strokes as last drawn, with the box size they were drawn in. Every resize rescales from
   * this snapshot (never from an already rescaled copy), so a rotation and back, or a transient
   * size (e.g. a full-page screenshot), cannot shrink the drawing cumulatively.
   */
  const drawnRef = useRef<{ data: ReturnType<SignaturePad["toData"]>; w: number; h: number } | null>(null);
  const [empty, setEmpty] = useState(true);
  const hintId = useId();
  const onEmptyRef = useRef(onEmptyChange);
  useEffect(() => {
    onEmptyRef.current = onEmptyChange;
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const pad = new SignaturePad(canvas, {
      penColor: "#111827",
      minWidth: 0.9,
      maxWidth: 2.8,
      backgroundColor: "rgba(0,0,0,0)", // transparent PNG
    });
    padRef.current = pad;
    let cssW = 0;
    let cssH = 0;
    const resize = () => {
      const w = canvas.offsetWidth;
      const h = canvas.offsetHeight;
      if (!w || !h || (w === cssW && h === cssH)) return; // mobile URL bar: no change, keep as is
      const ratio = Math.max(window.devicePixelRatio || 1, 1);
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
      canvas.getContext("2d")?.scale(ratio, ratio);
      cssW = w;
      cssH = h;
      const drawn = drawnRef.current;
      if (drawn?.data.length) {
        // keep the drawing: uniform scale so it still fits the new box
        const k = Math.min(w / drawn.w, h / drawn.h);
        pad.fromData(drawn.data.map((g) => ({ ...g, points: g.points.map((p) => ({ ...p, x: p.x * k, y: p.y * k })) })));
      } else {
        pad.clear(); // otherwise isEmpty() may be wrong
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    const changed = () => {
      drawnRef.current = { data: pad.toData(), w: cssW, h: cssH };
      const e = pad.isEmpty();
      setEmpty(e);
      onEmptyRef.current?.(e);
    };
    pad.addEventListener("endStroke", changed);
    return () => {
      observer.disconnect();
      pad.removeEventListener("endStroke", changed);
      pad.off();
      padRef.current = null;
    };
  }, []);

  useEffect(() => {
    const pad = padRef.current;
    if (!pad) return;
    if (disabled) pad.off();
    else pad.on();
  }, [disabled]);

  function clear() {
    padRef.current?.clear();
    drawnRef.current = null;
    setEmpty(true);
    onEmptyRef.current?.(true);
  }

  useImperativeHandle(ref, () => ({
    clear,
    isEmpty: () => padRef.current?.isEmpty() ?? true,
    toPng: () => (canvasRef.current && padRef.current && !padRef.current.isEmpty() ? exportSignaturePng(canvasRef.current) : null),
  }));

  return (
    <div className={cn("space-y-2", className)}>
      <div className="relative">
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={empty ? "Riquadro della firma, vuoto" : "Riquadro della firma, firmato"}
          aria-describedby={hintId}
          className={cn(
            "block h-48 w-full cursor-crosshair touch-none rounded-lg border-2 border-dashed border-muted-foreground/35 bg-white select-none sm:h-56",
            disabled && "cursor-not-allowed opacity-60",
          )}
        />
        {/* baseline and cross, like the signature line on paper (not part of the exported image) */}
        <div aria-hidden className="pointer-events-none absolute inset-x-6 bottom-12 flex items-end gap-2 sm:bottom-14">
          <span className="text-lg leading-none text-zinc-400">×</span>
          <span className="mb-0.5 h-px flex-1 bg-zinc-300" />
        </div>
      </div>
      <div className="flex items-center justify-between gap-3">
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
        <Button type="button" variant="ghost" className="h-11 shrink-0 md:h-9" onClick={clear} disabled={empty || disabled}>
          <Eraser aria-hidden />
          Cancella
        </Button>
      </div>
    </div>
  );
}
