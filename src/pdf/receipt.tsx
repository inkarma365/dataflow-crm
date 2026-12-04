import { Circle, Document, Image, Page, Path, renderToBuffer, Svg, Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import type { Db } from "@/db/client";
import { DECLARATION, type ReceiptCopies } from "@/domain/documents";
import { formatDate, formatWhen } from "@/lib/format";
import { requirePublicBaseUrl } from "@/server/deps";
import { loadDocumentData, type DocDevice, type DocumentData } from "@/server/documents";
import { UserError } from "@/server/errors";
import { registerFonts } from "./fonts";
import { QrCode } from "./qr";
import { base, FAINT, fitFontSize, INK, mm, MUTED, RULE, semibold, SHADE } from "./styles";

type Copy = "cliente" | "laboratorio";
const COPY_LABEL: Record<Copy, string> = { cliente: "Copia cliente", laboratorio: "Copia laboratorio" };

export { DECLARATION };
export const STUB_TITLE = "Segui lo stato della tua pratica";

/**
 * A4 in mm. The fixed footer is positioned with `top`: react-pdf 4.9 misplaces `bottom` on fixed
 * nodes (it measured from the whole flow height and the footer landed off the page).
 */
const PAGE_H = 297;
const MARGIN_X = 15;
const MARGIN_TOP = 11;
const FOOTER_TOP = PAGE_H - 11; // footer rule 11 mm from the bottom edge
const FLOW_BOTTOM = 14; // flow content ends 14 mm from the bottom edge
const STUB_H = 36; // cut-out stub, from its dashed line down
const STUB_GAP = 2;

const S = {
  page: {
    ...base,
    fontSize: 8.5,
    lineHeight: 1.32,
    paddingTop: mm(MARGIN_TOP),
    paddingBottom: mm(FLOW_BOTTOM),
    paddingHorizontal: mm(MARGIN_X),
    flexDirection: "column" as const,
  },
  label: {
    ...semibold,
    fontSize: 6.8,
    letterSpacing: 0.7,
    color: MUTED,
    textTransform: "uppercase" as const,
  },
  sectionTitle: {
    ...semibold,
    fontSize: 6.8,
    letterSpacing: 0.7,
    color: MUTED,
    textTransform: "uppercase" as const,
    borderBottomWidth: 0.5,
    borderBottomColor: RULE,
    paddingBottom: 2,
    marginBottom: 4,
  },
};

function Section({ title, children, style }: { title: string; children: ReactNode; style?: object }) {
  return (
    <View style={{ marginTop: mm(2.7), ...style }}>
      <Text style={S.sectionTitle} minPresenceAhead={mm(10)}>
        {title}
      </Text>
      {children}
    </View>
  );
}

/** Label / value line; skipped when the value is empty. */
function Field({ label, value, labelWidth = mm(23) }: { label: string; value: ReactNode; labelWidth?: number }) {
  if (value === null || value === undefined || value === "") return null;
  return (
    <View style={{ flexDirection: "row", marginBottom: 1 }}>
      <Text style={{ width: labelWidth, color: MUTED }}>{label}</Text>
      <Text style={{ flex: 1 }}>{value}</Text>
    </View>
  );
}

function Header({ data }: { data: DocumentData }) {
  const c = data.company;
  const muted = { fontSize: 7.5, color: MUTED, lineHeight: 1.4 };
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", borderBottomWidth: 1, borderBottomColor: INK, paddingBottom: mm(2.5) }}>
      <View style={{ flex: 1, paddingRight: mm(6) }}>
        <Text style={{ ...semibold, fontSize: 15, lineHeight: 1.1, marginBottom: 2 }}>{c.name}</Text>
        <Text style={muted}>{[c.legalName, c.address].filter(Boolean).join(" · ")}</Text>
        <Text style={muted}>
          {[c.vat && `P.IVA ${c.vat}`, c.rea && `REA ${c.rea}`, c.pec && `PEC ${c.pec}`].filter(Boolean).join(" · ")}
        </Text>
        <Text style={muted}>
          {[c.phone && `Tel. ${c.phone}`, c.email, c.website?.replace(/^https?:\/\//, "")].filter(Boolean).join(" · ")}
        </Text>
      </View>
      <View style={{ alignItems: "flex-end" }}>
        <Text style={S.label}>Pratica</Text>
        <Text style={{ ...semibold, fontSize: 17, lineHeight: 1.15, letterSpacing: 0.3 }}>{data.job.code}</Text>
        <Text style={{ fontSize: 8, color: MUTED, marginTop: 2 }}>Presa in carico il {formatWhen(data.job.createdAt)}</Text>
      </View>
    </View>
  );
}

function CustomerAndJob({ data }: { data: DocumentData }) {
  const { customer: c, job: j } = data;
  const company = c.kind === "azienda" && c.companyName;
  return (
    <View style={{ flexDirection: "row", gap: mm(8) }}>
      <Section title="Cliente" style={{ flex: 1 }}>
        <Text style={{ ...semibold, fontSize: 9.5, marginBottom: 1 }}>{company ? c.companyName : c.name}</Text>
        {company ? <Field label="Referente" value={c.name} labelWidth={mm(23)} /> : null}
        <Field label={company ? "P.IVA / C.F." : "Codice fiscale"} value={c.taxCode} labelWidth={mm(23)} />
        <Field label="Telefono" value={c.phone} labelWidth={mm(23)} />
        <Field label="Email" value={c.email} labelWidth={mm(23)} />
        <Field label="Indirizzo" value={c.address} labelWidth={mm(23)} />
      </Section>
      <Section title="Pratica" style={{ flex: 1 }}>
        <Field label="Reparto" value={j.workspaceLabel} />
        <Field label="Urgenza" value={j.urgency} />
        <Field label="Ingresso" value={j.tracking ? `${j.intakeMode} · spedizione ${j.tracking}` : j.intakeMode} />
        <Field label="Accettata da" value={j.createdBy} />
      </Section>
    </View>
  );
}

const COLS = { pos: mm(21), device: 0, capacity: mm(20), id: mm(62) };

function DeviceRow({ d, index, last, compact }: { d: DocDevice; index: number; last: boolean; compact: boolean }) {
  const name = [d.brand, d.model].filter(Boolean).join(" ");

  return (
    <View
      wrap={false}
      style={{ flexDirection: "row", paddingVertical: compact ? 1.2 : 2.2, borderBottomWidth: last ? 0 : 0.5, borderBottomColor: RULE }}
    >
      <Text style={{ width: COLS.pos, color: MUTED }}>{d.disk ? `Disco ${d.disk.n} di ${d.disk.of}` : String(index + 1)}</Text>
      <Text style={{ flex: 1, paddingRight: 4 }}>
        <Text style={semibold}>{d.typeLabel}</Text>
        {name ? ` · ${name}` : ""}
      </Text>
      <Text style={{ width: COLS.capacity }}>{d.capacity ?? "—"}</Text>
      <View style={{ width: COLS.id }}>
        <Text style={{ ...semibold, fontSize: fitFontSize(d.serial, COLS.id - 2, 8.5, 6.5) }}>{d.serial}</Text>
        {d.serialGenerated ? (
          <Text style={{ fontSize: 7, color: MUTED }}>Codice assegnato da Dataflow</Text>
        ) : null}
        {d.printedSerial ? <Text style={{ fontSize: 7, color: MUTED }}>Seriale letto: {d.printedSerial}</Text> : null}
      </View>
    </View>
  );
}

const sameKind = (a: DocDevice, b: DocDevice) =>
  a.typeLabel === b.typeLabel && a.brand === b.brand && a.model === b.model && a.capacity === b.capacity;

const GRID_COLUMNS = 4;
const CONTENT_W = 210 - 2 * MARGIN_X;

/**
 * Several identical devices (the usual NAS/RAID job): one descriptive line, then a compact grid
 * "Disco N: <identificativo>" — about a third of the height of one row per disk, so an 8-disk
 * RAID still fits on one A4 with conditions, signatures and stub.
 */
function DeviceGrid({ devices }: { devices: DocDevice[] }) {
  const d0 = devices[0];
  const name = [d0.brand, d0.model].filter(Boolean).join(" ");
  const disks = devices.every((d) => d.disk);
  const rows: DocDevice[][] = [];
  for (let i = 0; i < devices.length; i += GRID_COLUMNS) rows.push(devices.slice(i, i + GRID_COLUMNS));
  const cellW = mm(CONTENT_W / GRID_COLUMNS) - 6;
  return (
    <View>
      <Text style={{ backgroundColor: SHADE, paddingVertical: 2.5, paddingHorizontal: 3 }}>
        <Text style={semibold}>{d0.typeLabel}</Text>
        {[name, d0.capacity, `${devices.length} ${disks ? "dischi" : "dispositivi"}`]
          .filter(Boolean)
          .map((x) => ` · ${x}`)
          .join("")}
      </Text>
      <View style={{ paddingHorizontal: 3, paddingTop: 1 }}>
        {rows.map((row, r) => (
          <View key={r} wrap={false} style={{ flexDirection: "row", paddingVertical: 1.6 }}>
            {row.map((d, c) => {
              const i = r * GRID_COLUMNS + c;
              const label = `${disks ? "Disco" : "N."} ${d.disk?.n ?? i + 1}: `;
              const note = [d.serialGenerated ? "Codice assegnato da Dataflow" : null, d.printedSerial ? `Seriale letto: ${d.printedSerial}` : null]
                .filter(Boolean)
                .join(" · ");
              return (
                <View key={c} style={{ width: mm(CONTENT_W / GRID_COLUMNS) - 2, paddingRight: 4 }}>
                  <Text style={{ fontSize: fitFontSize(label + d.serial, cellW, 8.5, 6.5) }}>
                    <Text style={{ color: MUTED }}>{label}</Text>
                    <Text style={semibold}>{d.serial}</Text>
                  </Text>
                  {note ? <Text style={{ fontSize: 6.8, color: MUTED }}>{note}</Text> : null}
                </View>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
}

function Devices({ data }: { data: DocumentData }) {
  const head = { ...semibold, fontSize: 7, color: MUTED };
  const devs = data.devices;
  if (devs.length > 1 && devs.every((d) => sameKind(d, devs[0]))) {
    return (
      <Section title={`Dispositivi (${devs.length})`}>
        <DeviceGrid devices={devs} />
      </Section>
    );
  }
  return (
    <Section title={devs.length > 1 ? `Dispositivi (${devs.length})` : "Dispositivo"}>
      <View style={{ flexDirection: "row", backgroundColor: SHADE, paddingVertical: 2.5, paddingHorizontal: 3 }}>
        <Text style={{ ...head, width: COLS.pos }}>{devs.some((d) => d.disk) ? "Posizione" : "N."}</Text>
        <Text style={{ ...head, flex: 1 }}>Tipo, marca e modello</Text>
        <Text style={{ ...head, width: COLS.capacity }}>Capacità</Text>
        <Text style={{ ...head, width: COLS.id }}>Identificativo</Text>
      </View>
      <View style={{ paddingHorizontal: 3 }}>
        {devs.map((d, i) => (
          <DeviceRow key={`${d.serial}-${i}`} d={d} index={i} last={i === devs.length - 1} compact={devs.length > 3} />
        ))}
      </View>
    </Section>
  );
}

function Problem({ data }: { data: DocumentData }) {
  const j = data.job;
  const rd = j.workspace === "rd";
  return (
    <Section title="Problema dichiarato dal cliente">
      {j.symptoms.length ? <Text style={{ ...semibold, marginBottom: 1 }}>{j.symptoms.join(" · ")}</Text> : null}
      <Text style={{ marginBottom: 2.5 }}>{j.description}</Text>
      <View style={{ flexDirection: "row", gap: mm(8) }}>
        <View style={{ flex: 1 }}>
          <Field label="Accessori" value={j.accessories ?? "Nessuno"} labelWidth={mm(28)} />
          <Field label="Condizioni visive" value={j.visualCondition} labelWidth={mm(28)} />
        </View>
        <View style={{ flex: 1 }}>
          {rd ? <Field label="Dati prioritari" value={j.priorityData} labelWidth={mm(28)} /> : null}
          {rd ? <Field label="Destinazione dati" value={j.destinationMedia} labelWidth={mm(28)} /> : null}
        </View>
      </View>
    </Section>
  );
}

const NUMBERED = /^(\d+\.\s+[^.\n]{1,80}\.)\s+([\s\S]*)$/;
const isHeading = (p: string) => p.length < 90 && /\p{Lu}/u.test(p) && !/\p{Ll}/u.test(p);

function Paragraph({ text }: { text: string }) {
  const style = { marginBottom: 2.6 };
  if (isHeading(text)) return <Text style={{ ...style, ...semibold, letterSpacing: 0.3 }}>{text}</Text>;
  const m = NUMBERED.exec(text);
  if (!m) return <Text style={style}>{text}</Text>;
  return (
    <Text style={style}>
      <Text style={semibold}>{m[1]}</Text> {m[2]}
    </Text>
  );
}

/** Leading unnumbered paragraphs (draft notice, title) full width; the rest in two balanced columns. */
function Conditions({ text }: { text: string }) {
  const paras = text
    .split(/\n\s*\n/)
    .map((p) => p.trim().replace(/[ \t]*\n[ \t]*/g, " "))
    .filter(Boolean);
  const firstNumbered = paras.findIndex((p) => NUMBERED.test(p));
  const lead = firstNumbered > 0 ? paras.slice(0, firstNumbered) : [];
  const body = firstNumbered > 0 ? paras.slice(firstNumbered) : paras;
  const total = body.reduce((n, p) => n + p.length + 60, 0);
  let acc = 0;
  let split = body.length;
  for (let i = 0; i < body.length; i++) {
    acc += body[i].length + 60;
    if (acc >= total / 2) {
      // put paragraph i on the left only if that keeps the columns closer
      split = acc - total / 2 < body[i].length / 2 ? i + 1 : i;
      break;
    }
  }
  const col = { flex: 1 };
  return (
    <Section title="Condizioni di servizio">
      {/* 7.35 pt: at 7.5 a fully filled 4-disk NAS intake with the default conditions needs a second page */}
      <View style={{ fontSize: 7.35, lineHeight: 1.28, color: "#222222" }}>
        {lead.map((p, i) => (
          <Paragraph key={`l${i}`} text={p} />
        ))}
        <View style={{ flexDirection: "row", gap: mm(6) }}>
          <View style={col}>
            {body.slice(0, split).map((p, i) => (
              <Paragraph key={`a${i}`} text={p} />
            ))}
          </View>
          <View style={col}>
            {body.slice(split).map((p, i) => (
              <Paragraph key={`b${i}`} text={p} />
            ))}
          </View>
        </View>
      </View>
    </Section>
  );
}

const SIGNATURE_IMAGE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;

function SignatureBox({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <View style={{ flex: 1 }}>
      <View style={{ height: mm(13), justifyContent: "flex-end", borderBottomWidth: 0.75, borderBottomColor: INK }}>{children}</View>
      <Text style={{ fontSize: 7.5, color: MUTED, marginTop: 2 }}>{label}</Text>
    </View>
  );
}

/** How the drawn signature was given: the box label suffix and the sentence beside the image. */
const DRAWN_TEXT = { schermo: "sullo schermo", link: "online" } as const;

/**
 * Declaration + signatures, never split across pages.
 * - schermo / link (`signature.dataUrl`): the image with name and time ("firmato sullo schermo" /
 *   "firmato online");
 * - carta: blank line left free for the pen, the label adds "Firmato su carta il <data>";
 * - not signed yet: blank lines.
 */
function Signatures({ data, printedAt }: { data: DocumentData; printedAt: Date }) {
  const sig = data.job.signature;
  const drawn = sig && sig.mode !== "carta" && sig.dataUrl && SIGNATURE_IMAGE.test(sig.dataUrl) ? sig : null;
  const how = drawn ? DRAWN_TEXT[drawn.mode === "link" ? "link" : "schermo"] : null;
  const paper = sig?.mode === "carta" ? sig : null;
  // the date the declaration was signed; not signed yet → the day this sheet is printed
  const signedOn = sig ? new Date(sig.signedAt) : printedAt;
  return (
    <View wrap={false} style={{ marginTop: mm(2.2) }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" }}>
        <Text style={{ ...semibold, fontSize: 8.5, flex: 1 }}>{DECLARATION}.</Text>
        <Text style={{ fontSize: 8, color: MUTED }}>Data: {formatDate(signedOn)}</Text>
      </View>
      <View style={{ flexDirection: "row", gap: mm(14) }}>
        <SignatureBox
          label={
            drawn
              ? `Firma del cliente — firmato ${how}`
              : paper
                ? `Firma del cliente — Firmato su carta il ${formatDate(new Date(paper.signedAt))}`
                : "Firma del cliente"
          }
        >
          {drawn ? (
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: mm(3) }}>
              {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image, not an <img> */}
              <Image src={drawn.dataUrl!} style={{ height: mm(12.5), maxWidth: mm(45), objectFit: "contain" }} />
              <Text style={{ flex: 1, fontSize: 7, color: MUTED, paddingBottom: 2 }}>
                Firmato {how} da {drawn.name} il {formatWhen(new Date(drawn.signedAt))}
              </Text>
            </View>
          ) : null}
        </SignatureBox>
        <SignatureBox label="Firma per Dataflow" />
      </View>
    </View>
  );
}

/** Lucide "scissors", stroked, pointing right along the cut line. */
function Scissors() {
  const stroke = { stroke: MUTED, strokeWidth: 1.8, fill: "none", strokeLinecap: "round" as const };
  return (
    <Svg width={11} height={11} viewBox="0 0 24 24">
      <Circle cx={6} cy={6} r={3} {...stroke} />
      <Circle cx={6} cy={18} r={3} {...stroke} />
      <Path d="M20 4 8.12 15.88" {...stroke} />
      <Path d="M14.47 14.48 20 20" {...stroke} />
      <Path d="M8.12 8.12 12 12" {...stroke} />
    </Svg>
  );
}

/** Customer copy only: cut-out stub with the code and the QR of the public status page. */
function Stub({ data }: { data: DocumentData }) {
  const c = data.company;
  return (
    <View style={{ height: mm(STUB_H) }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Scissors />
        <View style={{ flex: 1, borderTopWidth: 0.9, borderTopColor: FAINT, borderStyle: "dashed" }} />
        <Text style={{ fontSize: 6.5, color: FAINT }}>ritaglia e conserva</Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", paddingTop: mm(1.5), paddingLeft: mm(1) }}>
        <View style={{ flex: 1, paddingRight: mm(6) }}>
          <Text style={{ ...semibold, fontSize: 11 }}>{STUB_TITLE}</Text>
          <Text style={{ ...semibold, fontSize: 20, letterSpacing: 0.4, lineHeight: 1.2, marginTop: 2 }}>{data.job.code}</Text>
          <Text style={{ fontSize: 8.5, marginTop: mm(1.5), maxWidth: mm(105) }}>
            Inquadra il codice QR con la fotocamera del telefono: vedrai lo stato aggiornato della pratica e, quando
            pronto, il preventivo da approvare.
          </Text>
          <Text style={{ fontSize: 7.5, color: MUTED, marginTop: mm(1.5) }}>
            Presa in carico il {formatDate(data.job.createdAt)} · {[c.name, c.phone, c.email].filter(Boolean).join(" · ")}
          </Text>
        </View>
        <QrCode text={data.publicUrl} symbolMm={26} />
      </View>
    </View>
  );
}

function Footer({ copy, code }: { copy: Copy; code: string }) {
  return (
    <View
      fixed
      style={{
        position: "absolute",
        top: mm(FOOTER_TOP),
        left: mm(MARGIN_X),
        right: mm(MARGIN_X),
        flexDirection: "row",
        justifyContent: "space-between",
        borderTopWidth: 0.5,
        borderTopColor: RULE,
        paddingTop: 3,
        fontSize: 7.5,
        color: MUTED,
      }}
    >
      <Text style={{ ...semibold, color: INK }}>{COPY_LABEL[copy]}</Text>
      <Text>{code} · Ricevuta di presa in carico</Text>
      <Text render={({ subPageNumber, subPageTotalPages }) => `Pagina ${subPageNumber} di ${subPageTotalPages}`} />
    </View>
  );
}

function ReceiptCopy({ data, copy, printedAt }: { data: DocumentData; copy: Copy; printedAt: Date }) {
  return (
    <Page size="A4" style={S.page}>
      <Header data={data} />
      <Text style={{ ...semibold, fontSize: 12.5, marginTop: mm(3) }}>
        Ricevuta di presa in carico — {data.job.workspaceLabel}
      </Text>
      <CustomerAndJob data={data} />
      <Devices data={data} />
      <Problem data={data} />
      <Conditions text={data.conditions} />
      {copy === "cliente" ? (
        // Signatures + stub: one unbreakable block that grows to the page end, so the stub sits at the
        // bottom and, if the copy must overflow, signatures and stub move to the last page together.
        <View wrap={false} style={{ flexGrow: 1, justifyContent: "space-between" }}>
          <Signatures data={data} printedAt={printedAt} />
          <View style={{ paddingTop: mm(STUB_GAP) }}>
            <Stub data={data} />
          </View>
        </View>
      ) : (
        <Signatures data={data} printedAt={printedAt} />
      )}
      <Footer copy={copy} code={data.job.code} />
    </Page>
  );
}

export function ReceiptDocument({
  data,
  copies,
  printedAt = new Date(),
}: {
  data: DocumentData;
  copies: ReceiptCopies;
  printedAt?: Date;
}) {
  const list: Copy[] = copies === "entrambe" ? ["cliente", "laboratorio"] : [copies];
  return (
    <Document
      title={`Ricevuta ${data.job.code}`}
      author={data.company.name}
      creator="Dataflow CRM"
      producer="Dataflow CRM"
      language="it-IT"
    >
      {list.map((copy) => (
        <ReceiptCopy key={copy} data={data} copy={copy} printedAt={printedAt} />
      ))}
    </Document>
  );
}

/**
 * A4 intake receipt. `copies`: "cliente" (with the cut-out stub), "laboratorio", or both (customer
 * copy first). Throws UserError("Pratica non trovata") for an unknown job. Never prints the RD
 * password: `loadDocumentData` does not read it.
 */
export async function renderReceipt(
  db: Db,
  jobId: string,
  /**
   * `unsigned`: blank signature lines and the current conditions even when the job is signed (the
   * remote sign link email). Otherwise a signed receipt prints the conditions that were signed.
   */
  opts: { copies: ReceiptCopies; baseUrl?: string; now?: Date; unsigned?: boolean },
): Promise<Buffer> {
  const data = loadDocumentData(db, jobId, opts.baseUrl ?? requirePublicBaseUrl(), { unsigned: opts.unsigned });
  if (!data) throw new UserError("Pratica non trovata");
  registerFonts();
  return renderToBuffer(<ReceiptDocument data={data} copies={opts.copies} printedAt={opts.now ?? new Date()} />);
}
