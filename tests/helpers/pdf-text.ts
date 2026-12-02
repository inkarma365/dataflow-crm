import { inflateSync } from "node:zlib";

/**
 * Minimal text extraction for the PDFs react-pdf/pdfkit write (tests only).
 *
 * Text drawn with an embedded TTF is NOT stored as readable characters: content streams hold
 * glyph ids (`[<0012003a> -5 <0040>] TJ`) and each font carries a ToUnicode CMap. A plain
 * string search of an uncompressed PDF would therefore never find "pin-4321" even if it were
 * printed. This inflates every stream, maps glyph ids back to Unicode through the ToUnicode
 * CMaps and returns the text, one line per BT…ET block.
 */

type PdfObject = { dict: string; stream: Buffer | null };

function parseObjects(pdf: Buffer): Map<number, PdfObject> {
  const s = pdf.toString("latin1");
  const out = new Map<number, PdfObject>();
  const re = /(\d+) 0 obj\s*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    const end = s.indexOf("endobj", start);
    if (end < 0) break;
    const body = s.slice(start, end);
    const si = body.indexOf("stream");
    let dict = body;
    let stream: Buffer | null = null;
    if (si >= 0 && body.slice(0, si).trimEnd().endsWith(">>")) {
      dict = body.slice(0, si);
      let from = si + "stream".length;
      if (body[from] === "\r") from++;
      if (body[from] === "\n") from++;
      const len = Number(/\/Length (\d+)/.exec(dict)?.[1] ?? NaN);
      const raw = Number.isFinite(len) ? body.slice(from, from + len) : body.slice(from, body.lastIndexOf("endstream"));
      stream = Buffer.from(raw, "latin1");
      if (/\/FlateDecode/.test(dict)) {
        try {
          stream = inflateSync(stream);
        } catch {
          /* leave as is */
        }
      }
    }
    out.set(Number(m[1]), { dict, stream });
    re.lastIndex = end;
  }
  return out;
}

const hexToCodes = (hex: string) => (hex.match(/[0-9a-fA-F]{4}/g) ?? []).map((h) => parseInt(h, 16));

function utf16(hex: string): string {
  const units = hexToCodes(hex.replace(/\s+/g, ""));
  return String.fromCharCode(...units);
}

/** ToUnicode CMap: `<0000> <00ff> [<0041> <0042> …]`, `<a> <b> <dst>` and bfchar entries. */
function parseCmap(text: string): Map<number, string> {
  const map = new Map<number, string>();
  for (const block of text.match(/beginbfrange([\s\S]*?)endbfrange/g) ?? []) {
    const re = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(\[[^\]]*\]|<[0-9a-fA-F\s]+>)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(block))) {
      const lo = parseInt(m[1], 16);
      const hi = parseInt(m[2], 16);
      if (m[3].startsWith("[")) {
        const dsts = m[3].match(/<([0-9a-fA-F\s]*)>/g) ?? [];
        dsts.forEach((d, i) => map.set(lo + i, utf16(d.slice(1, -1))));
      } else {
        const base = hexToCodes(m[3].slice(1, -1).replace(/\s+/g, ""));
        for (let c = lo; c <= hi; c++) {
          const units = [...base];
          units[units.length - 1] += c - lo;
          map.set(c, String.fromCharCode(...units));
        }
      }
    }
  }
  for (const block of text.match(/beginbfchar([\s\S]*?)endbfchar/g) ?? []) {
    const re = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F\s]+)>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(block))) map.set(parseInt(m[1], 16), utf16(m[2]));
  }
  return map;
}

export type PdfInfo = {
  /** Decoded text, one line per BT…ET block. */
  text: string;
  /** Text with all whitespace runs collapsed to one space (for phrase search across lines). */
  flat: string;
  pages: number;
  /** Decoded text of each page, in page order. */
  pageTexts: string[];
  /** Every stream inflated + the raw file, as latin1 (for "never anywhere in the file" checks). */
  everything: string;
};

/**
 * True when `needle` appears anywhere in the PDF: in the decoded text even if wrapped across lines
 * or split by spaces (whitespace is removed on both sides before searching), or in the raw
 * file / inflated streams. Use it for "never printed" checks such as the RD secret.
 */
export function pdfMentions(pdf: PdfInfo, needle: string): boolean {
  const compact = (s: string) => s.replace(/\s+/g, "");
  return pdf.flat.includes(needle) || compact(pdf.text).includes(compact(needle)) || pdf.everything.includes(needle);
}

export function readPdf(pdf: Buffer): PdfInfo {
  const objs = parseObjects(pdf);
  // font resource name (F1…) → ToUnicode map
  const fontMaps = new Map<string, Map<number, string>>();
  for (const { dict } of objs.values()) {
    for (const block of dict.match(/\/Font\s*<<([^>]*)>>/g) ?? []) {
      for (const [, name, ref] of block.matchAll(/\/([\w.+-]+)\s+(\d+) 0 R/g)) {
        if (fontMaps.has(name)) continue;
        const font = objs.get(Number(ref));
        const tu = font && /\/ToUnicode (\d+) 0 R/.exec(font.dict)?.[1];
        const cmap = tu ? objs.get(Number(tu))?.stream : null;
        if (cmap) fontMaps.set(name, parseCmap(cmap.toString("latin1")));
      }
    }
  }

  // pages in file order (pdfkit writes them in document order)
  const contentRefs: number[] = [];
  for (const { dict } of objs.values()) {
    if (!/\/Type \/Page\b(?!s)/.test(dict)) continue;
    const c = /\/Contents (\d+) 0 R/.exec(dict)?.[1];
    if (c) contentRefs.push(Number(c));
  }
  const pageTexts: string[] = [];
  for (const ref of contentRefs) {
    const lines: string[] = [];
    const content = objs.get(ref)?.stream?.toString("latin1") ?? "";
    let font: Map<number, string> | undefined;
    for (const block of content.match(/BT[\s\S]*?ET/g) ?? []) {
      let line = "";
      const re = /\/([\w.+-]+)\s+[-\d.]+\s+Tf|\[([^\]]*)\]\s*TJ|<([0-9a-fA-F]*)>\s*Tj/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(block))) {
        if (m[1]) {
          font = fontMaps.get(m[1]);
          continue;
        }
        const hexes = m[2] !== undefined ? [...m[2].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => x[1]) : [m[3]];
        for (const h of hexes) for (const code of hexToCodes(h)) line += font?.get(code) ?? "�";
      }
      lines.push(line);
    }
    pageTexts.push(lines.join("\n"));
  }
  const text = pageTexts.join("\n");
  const pages = [...objs.values()].filter((o) => /\/Type \/Page\b(?!s)/.test(o.dict)).length;
  const everything = [pdf.toString("latin1"), ...[...objs.values()].map((o) => o.stream?.toString("latin1") ?? "")].join("\n");
  return { text, flat: text.replace(/\s+/g, " "), pages, pageTexts, everything };
}
