import { Path, Rect, Svg } from "@react-pdf/renderer";
import QRCode from "qrcode";

/** Module matrix (row-major, true = dark) of a QR code with error correction M. */
export function qrModules(text: string): boolean[][] {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = modules.size;
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => modules.data[r * n + c] === 1));
}

/** One SVG path for all dark modules (horizontal runs merged), in module units. */
function qrPath(m: boolean[][], offset: number): string {
  const parts: string[] = [];
  m.forEach((row, r) => {
    let c = 0;
    while (c < row.length) {
      if (!row[c]) {
        c++;
        continue;
      }
      const start = c;
      while (c < row.length && row[c]) c++;
      parts.push(`M${start + offset} ${r + offset}h${c - start}v1h${start - c}z`);
    }
  });
  return parts.join("");
}

export const QR_QUIET_MODULES = 4;

/**
 * Vector QR code (crisp at any printer resolution) on a white square that includes the
 * 4-module quiet zone. `symbolMm` is the size of the code itself, excluding the quiet zone;
 * the whole box measures `qrBoxMm(text, symbolMm)`.
 */
export function QrCode({ text, symbolMm }: { text: string; symbolMm: number }) {
  const m = qrModules(text);
  const total = m.length + 2 * QR_QUIET_MODULES;
  const box = qrBoxMm(text, symbolMm);
  return (
    <Svg width={`${box}mm`} height={`${box}mm`} viewBox={`0 0 ${total} ${total}`}>
      <Rect x={0} y={0} width={total} height={total} fill="#ffffff" />
      <Path d={qrPath(m, QR_QUIET_MODULES)} fill="#000000" />
    </Svg>
  );
}

/** Outer size (mm) of the QR box: symbol plus quiet zone on both sides. */
export function qrBoxMm(text: string, symbolMm: number): number {
  const n = qrModules(text).length;
  return (symbolMm * (n + 2 * QR_QUIET_MODULES)) / n;
}
