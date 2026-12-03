"use server";

import { headers } from "next/headers";
import { getDb } from "@/db/client";
import { clientIp } from "@/lib/client-ip";
import { getDeps } from "@/server/deps";
import { userMessage } from "@/server/errors";
import { isPublicToken } from "@/server/public-job";
import { SIGNATURE_DATA_URL_MAX, SIGNATURE_TOO_LARGE, signByToken } from "@/server/signature";

export type SignState =
  | { kind: "idle" }
  | { kind: "error"; error: string }
  | { kind: "ok" }
  | { kind: "used" }
  | { kind: "expired" }
  | { kind: "not_found" };

/**
 * Public action: NO session. The token (unguessable, from the page URL) is the only
 * authorisation; signByToken resolves it before touching the image, then checks again and writes
 * in one synchronous transaction, so a double
 * submit answers "used". FormData (strings only): token, name, signature (PNG data URL) and
 * conditionsHash (the conditions the page showed: changed since → "ricarica la pagina").
 * The page is not revalidated: the panel keeps showing the outcome; a later visit shows
 * "Ricevuta già firmata".
 */
export async function signByTokenAction(_prev: SignState, form: FormData): Promise<SignState> {
  // only string fields: a File (multipart) or a missing field becomes "" and fails validation
  const field = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : "";
  };
  const token = field("token");
  if (!isPublicToken(token)) return { kind: "not_found" };
  // before anything else: an oversized signature string is refused unread (the proxy already caps
  // the body at 512 KB; signByToken resolves the token before decoding the image)
  if (field("signature").length > SIGNATURE_DATA_URL_MAX) return { kind: "error", error: SIGNATURE_TOO_LARGE };
  const h = await headers();
  try {
    const r = signByToken(
      getDb(),
      {
        token,
        pngDataUrl: field("signature"),
        signerName: field("name"),
        ip: clientIp(h),
        userAgent: h.get("user-agent"),
        conditionsHash: field("conditionsHash"),
      },
      getDeps(),
    );
    return { kind: r };
  } catch (e) {
    return { kind: "error", error: userMessage(e, "signByToken") };
  }
}
