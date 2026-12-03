import { renderToBuffer } from "@react-pdf/renderer";
import type { Db } from "@/db/client";
import { WORKSPACES, type Workspace } from "@/domain/catalog";
import { cleanText } from "@/domain/documents";
import { renderTemplate } from "@/domain/templates";
import type { DocumentData } from "@/server/documents";
import { getSettings } from "@/server/settings";
import { registerFonts } from "./fonts";
import { printable } from "./glyphs";
import { ReceiptDocument } from "./receipt";

export const PREVIEW_CODE = "ANTEPRIMA";

export type ConditionsPreviewInput = {
  workspace: Workspace;
  /** The conditions text as typed in the form (unsaved), with {{custodyDays}} / {{workCopyDays}}. */
  text: string;
  custodyDays: number;
  workCopyDays: number;
};

const txt = (s: string, multiline = false) => printable(cleanText(s, multiline) ?? "");

/**
 * Sample receipt (customer copy) with a fake customer and device, code "ANTEPRIMA", using the
 * given conditions text: lets the admin check the layout before saving. No job is read.
 */
export function previewDocumentData(db: Db, input: ConditionsPreviewInput, baseUrl: string, now = new Date()): DocumentData {
  const company = Object.fromEntries(
    Object.entries(getSettings(db).company).map(([k, v]) => [k, txt(v)]),
  ) as DocumentData["company"];
  const rd = input.workspace === "rd";
  return {
    company,
    job: {
      id: "anteprima",
      code: PREVIEW_CODE,
      workspace: input.workspace,
      workspaceLabel: WORKSPACES[input.workspace].label,
      createdAt: now,
      urgency: "Standard",
      intakeMode: "Banco",
      tracking: null,
      symptoms: rd ? ["Non rilevato"] : ["Non si accende"],
      description: "ANTEPRIMA delle condizioni con cliente e dispositivo di esempio: documento non valido.",
      accessories: null,
      visualCondition: null,
      priorityData: null,
      destinationMedia: null,
      signature: null,
      createdBy: null,
    },
    customer: {
      kind: "privato",
      name: "Cliente di esempio (ANTEPRIMA)",
      companyName: null,
      taxCode: null,
      phone: "+39 000 000 0000",
      email: null,
      address: null,
    },
    devices: [
      {
        typeLabel: rd ? "HDD" : "Scheda PC/notebook",
        brand: "Marca",
        model: "Modello di esempio",
        capacity: rd ? "1 TB" : null,
        serial: PREVIEW_CODE,
        serialGenerated: false,
        printedSerial: null,
        disk: null,
      },
    ],
    conditions: txt(
      renderTemplate(input.text, { custodyDays: String(input.custodyDays), workCopyDays: String(input.workCopyDays) }),
      true,
    ),
    publicUrl: `${baseUrl}/s/anteprima`,
    jobUrl: `${baseUrl}/impostazioni/condizioni`,
  };
}

export async function renderConditionsPreview(db: Db, input: ConditionsPreviewInput, baseUrl: string): Promise<Buffer> {
  const data = previewDocumentData(db, input, baseUrl);
  registerFonts();
  return renderToBuffer(<ReceiptDocument data={data} copies="cliente" />);
}
