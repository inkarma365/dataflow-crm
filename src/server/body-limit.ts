/** Outcome of reading a form body with a size cap: 413 when too large, 400 when not a form. */
export type LimitedForm = { ok: true; data: FormData } | { ok: false; status: 400 | 413 };

/**
 * Reads a POST form (multipart or urlencoded) without ever buffering more than `limit` bytes:
 * a declared Content-Length over the limit is refused before reading, and a chunked body is
 * counted while streaming and cancelled as soon as it passes the limit.
 */
export async function readLimitedFormData(req: Request, limit: number): Promise<LimitedForm> {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) return { ok: false, status: 413 };
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    body.set(c, at);
    at += c.byteLength;
  }
  try {
    const data = await new Response(body, {
      headers: { "content-type": req.headers.get("content-type") ?? "" },
    }).formData();
    return { ok: true, data };
  } catch {
    return { ok: false, status: 400 };
  }
}
