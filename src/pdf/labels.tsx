import { Document, Line, Page, renderToBuffer, Svg, Text, View } from "@react-pdf/renderer";
import type { Db } from "@/db/client";
import { labelCustomerName } from "@/domain/documents";
import { LABEL_GRID, LABELS_PER_PAGE, labelGrid, type LabelSlot } from "@/domain/label-grid";
import { formatDate } from "@/lib/format";
import { requirePublicBaseUrl } from "@/server/deps";
import { loadDocumentData, type DocDevice, type DocumentData } from "@/server/documents";
import { UserError } from "@/server/errors";
import { registerFonts } from "./fonts";
import { qrBoxMm, QrCode } from "./qr";
import { base, FAINT, fitFontSize, mm, MUTED, semibold } from "./styles";

const G = LABEL_GRID;
const PAD = 4; // mm inside each card
const QR_SYMBOL = 23; // mm, excluding the quiet zone
const GAP = 2.5; // mm between text and QR

/** Dashed cut lines around the used cards; shared edges are drawn once. */
function CutLines({ slots }: { slots: LabelSlot[] }) {
  const seen = new Set<string>();
  const lines: [number, number, number, number][] = [];
  const add = (x1: number, y1: number, x2: number, y2: number) => {
    const k = `${x1},${y1},${x2},${y2}`;
    if (!seen.has(k)) {
      seen.add(k);
      lines.push([x1, y1, x2, y2]);
    }
  };
  for (const { xMm: x, yMm: y } of slots) {
    add(x, y, x + G.widthMm, y); // top
    add(x, y + G.heightMm, x + G.widthMm, y + G.heightMm); // bottom
    add(x, y, x, y + G.heightMm); // left
    add(x + G.widthMm, y, x + G.widthMm, y + G.heightMm); // right
  }
  return (
    <Svg
      style={{ position: "absolute", top: 0, left: 0 }}
      width={mm(G.pageWidthMm)}
      height={mm(G.pageHeightMm)}
      viewBox={`0 0 ${G.pageWidthMm} ${G.pageHeightMm}`}
    >
      {lines.map(([x1, y1, x2, y2]) => (
        <Line key={`${x1}-${y1}-${x2}-${y2}`} x1={x1} y1={y1} x2={x2} y2={y2} stroke={FAINT} strokeWidth={0.2} strokeDasharray="1.6 1.1" />
      ))}
    </Svg>
  );
}

/**
 * Line caps so extreme text never runs past the 55 mm card: react-pdf cuts at `maxLines` and ends
 * with "…". Pre-clipping by characters keeps its appended ellipsis from overhanging the column.
 */
const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const capped = (lines: number) => ({ maxLines: lines, textOverflow: "ellipsis" as const });

function Label({ data, d, slot }: { data: DocumentData; d: DocDevice; slot: LabelSlot }) {
  const model = [d.typeLabel, [d.brand, d.model].filter(Boolean).join(" "), d.capacity].filter(Boolean).join(" · ");
  // explicit text column width (card minus padding, QR box and gap): a flex column would widen
  // to fit a long serial and slide under the QR
  const textMm = G.widthMm - 2 * PAD - qrBoxMm(data.jobUrl, QR_SYMBOL) - GAP;
  const idSize = fitFontSize(d.serial, mm(textMm) - 2, 11, 7);
  return (
    <View
      style={{
        position: "absolute",
        left: mm(slot.xMm),
        top: mm(slot.yMm),
        width: mm(G.widthMm),
        height: mm(G.heightMm),
        padding: mm(PAD),
        flexDirection: "row",
        alignItems: "center",
      }}
    >
      <View style={{ width: mm(textMm), height: "100%", marginRight: mm(GAP) }}>
        <Text style={{ ...semibold, fontSize: 6.8, letterSpacing: 0.7, color: MUTED, textTransform: "uppercase", ...capped(1) }}>
          {clip(`${data.company.name} · ${data.job.workspaceLabel}`, 60)}
        </Text>
        <Text style={{ ...semibold, fontSize: 19, letterSpacing: 0.3, lineHeight: 1.15, marginTop: 1 }}>{data.job.code}</Text>
        <Text style={{ ...semibold, fontSize: idSize, marginTop: mm(1.8), ...capped(2) }}>{clip(d.serial, 64)}</Text>
        {d.serialGenerated ? <Text style={{ fontSize: 6.8, color: MUTED }}>Codice assegnato da Dataflow</Text> : null}
        <Text style={{ fontSize: 7.8, marginTop: mm(1), ...capped(2) }}>{clip(model, 110)}</Text>
        {d.disk ? <Text style={{ ...semibold, fontSize: 7.8 }}>{`Disco ${d.disk.n} di ${d.disk.of}`}</Text> : null}
        <View style={{ flexGrow: 1 }} />
        <Text style={{ fontSize: 8.5, ...capped(2) }}>
          {labelCustomerName(data.customer)} · {formatDate(data.job.createdAt)}
        </Text>
      </View>
      <QrCode text={data.jobUrl} symbolMm={QR_SYMBOL} />
    </View>
  );
}

export function LabelsDocument({ data }: { data: DocumentData }) {
  const slots = labelGrid(data.devices.length);
  const pages = Array.from({ length: Math.ceil(slots.length / LABELS_PER_PAGE) }, (_, p) =>
    slots.map((s, i) => ({ s, i })).filter(({ s }) => s.page === p),
  );
  return (
    <Document title={`Etichette ${data.job.code}`} author={data.company.name} creator="Dataflow CRM" producer="Dataflow CRM" language="it-IT">
      {pages.map((items, p) => (
        <Page key={p} size="A4" style={{ ...base }}>
          <CutLines slots={items.map(({ s }) => s)} />
          {items.map(({ s, i }) => (
            <Label key={i} data={data} d={data.devices[i]} slot={s} />
          ))}
        </Page>
      ))}
    </Document>
  );
}

/**
 * A4 sheet of 99×55 mm cut-out cards, one per device: job code, device identifier (serial or DF-),
 * "Disco N di M", short customer name (no phone/email), intake date and a QR to `/pratiche/<id>`.
 */
export async function renderLabels(db: Db, jobId: string, opts: { baseUrl?: string } = {}): Promise<Buffer> {
  const data = loadDocumentData(db, jobId, opts.baseUrl ?? requirePublicBaseUrl());
  if (!data) throw new UserError("Pratica non trovata");
  if (!data.devices.length) throw new UserError("La pratica non ha dispositivi");
  registerFonts();
  return renderToBuffer(<LabelsDocument data={data} />);
}
