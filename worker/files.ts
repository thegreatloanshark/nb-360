/**
 * Files on tickets (DSA desk, VH360 desk and NB 360): PDF, JPG, PNG and HEIC, up to 10 MB each and 5 per message,
 * kept in R2 (binding FILES, bucket nb360-files) for as long as the ticket exists.
 *
 * Upload first (POST /upload, the raw file as the body), which returns {id, claim}; then send [{id, claim}] with the
 * ticket or reply, and attachFiles() ties them to it. Only whoever holds the claim can attach a file, once. Files never
 * attached are deleted after a day. Downloads (GET /files/<id>) check the asker may see the ticket.
 */
import { type Env, UserError, all, one, run, newId } from "./api";

export const MAX_FILES = 5;
export const MAX_BYTES = 10 * 1024 * 1024;
export type FileRef = { id: string; name: string; size: number; type: string };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** The file's real type from its first bytes; never trust the name or the browser's type. */
function sniff(b: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  if (b[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (ascii(4, 8) === "ftyp" && /^(heic|heix|hevc|heim|heis|mif1|msf1)$/.test(ascii(8, 12))) return "image/heic";
  return null;
}

const cleanName = (n: string) =>
  n.replace(/[\u0000-\u001f\u007f"\\/]/g, "").trim().slice(-120) || "file";

/** POST /upload: anyone may upload (DSAs have no sign-in); limited per visitor, and useless until attached. */
export async function upload(req: Request, env: Env): Promise<Response> {
  if (req.method !== "POST") return json({ error: "Not found." }, 404);
  if (!env.FILES) return json({ error: "Attachments aren't switched on yet." }, 503);
  const visitor = req.headers.get("cf-connecting-ip") ?? "local";
  if (env.DSA_LIMIT && !(await env.DSA_LIMIT.limit({ key: `up:${visitor}` })).success)
    return json({ error: "Too many uploads. Wait a minute and try again." }, 429);
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MAX_BYTES) return json({ error: "Files can be up to 10 MB." }, 413);
  const body = new Uint8Array(await req.arrayBuffer());
  if (!body.length) return json({ error: "The file is empty." }, 400);
  if (body.length > MAX_BYTES) return json({ error: "Files can be up to 10 MB." }, 413);
  const type = sniff(body);
  if (!type) return json({ error: "Attach a PDF, JPG, PNG or HEIC file." }, 415);
  const name = cleanName(decodeURIComponent(req.headers.get("x-file-name") ?? "file"));
  const id = newId();
  const claim = newId() + newId();
  await env.FILES.put(`t/${id}`, body, { httpMetadata: { contentType: type } });
  await run(
    env,
    "INSERT INTO attachments (id, ticket_id, message_id, name, type, size, uploader, claim, created_at) VALUES (?, NULL, NULL, ?, ?, ?, 'pending', ?, ?)",
    id, name, type, body.length, claim, Date.now(),
  );
  return json({ data: { id, claim, name, size: body.length, type } });
}

/** Ties uploaded files to a ticket (and a message, or null for the ticket's first message). */
export async function attachFiles(env: Env, ticketId: string, messageId: string | null, files: unknown, uploader: string) {
  const list = Array.isArray(files) ? files : [];
  if (!list.length) return;
  if (list.length > MAX_FILES) throw new UserError(`Attach up to ${MAX_FILES} files at a time.`);
  for (const f of list as { id?: unknown; claim?: unknown }[]) {
    const r = await env.DB.prepare(
      "UPDATE attachments SET ticket_id = ?, message_id = ?, uploader = ? WHERE id = ? AND claim = ? AND ticket_id IS NULL",
    )
      .bind(ticketId, messageId, uploader, String(f?.id ?? ""), String(f?.claim ?? ""))
      .run();
    if (!r.meta.changes) throw new UserError("A file couldn't be attached. Remove it and attach it again.");
  }
}

/** Checks the files can be attached before anything is saved, so a bad file doesn't leave half a ticket. */
export async function checkFiles(env: Env, files: unknown) {
  const list = Array.isArray(files) ? files : [];
  if (list.length > MAX_FILES) throw new UserError(`Attach up to ${MAX_FILES} files at a time.`);
  if (list.length && !env.FILES) throw new UserError("Attachments aren't switched on yet.");
  for (const f of list as { id?: unknown; claim?: unknown }[]) {
    const ok = await one<{ id: string }>(
      env,
      "SELECT id FROM attachments WHERE id = ? AND claim = ? AND ticket_id IS NULL",
      String(f?.id ?? ""),
      String(f?.claim ?? ""),
    );
    if (!ok) throw new UserError("A file couldn't be attached. Remove it and attach it again.");
  }
}

/** A ticket's files, by message id ("" for the files sent with the ticket itself). */
export async function filesOf(env: Env, ticketId: string): Promise<Record<string, FileRef[]>> {
  const rows = await all<FileRef & { message_id: string | null }>(
    env,
    "SELECT id, name, size, type, message_id FROM attachments WHERE ticket_id = ? ORDER BY created_at",
    ticketId,
  );
  const out: Record<string, FileRef[]> = {};
  for (const r of rows) (out[r.message_id ?? ""] ??= []).push({ id: r.id, name: r.name, size: r.size, type: r.type });
  return out;
}

/** GET /files/<id>, once `mayView` says the asker may see the file's ticket. */
export async function download(env: Env, id: string, mayView: (ticketId: string) => Promise<boolean>): Promise<Response> {
  const a = await one<{ ticket_id: string | null; name: string; type: string }>(env, "SELECT ticket_id, name, type FROM attachments WHERE id = ?", id);
  if (!a?.ticket_id || !env.FILES || !(await mayView(a.ticket_id))) return json({ error: "Not found." }, 404);
  const obj = await env.FILES.get(`t/${id}`);
  if (!obj) return json({ error: "Not found." }, 404);
  return new Response(obj.body, {
    headers: {
      "content-type": a.type,
      "content-disposition": `${a.type === "application/pdf" || a.type.startsWith("image/") ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(a.name)}`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
    },
  });
}

/** Hourly: files uploaded but never attached go after a day. */
export async function dropUnattached(env: Env) {
  if (!env.FILES) return 0;
  const old = await all<{ id: string }>(env, "SELECT id FROM attachments WHERE ticket_id IS NULL AND created_at < ? LIMIT 200", Date.now() - 86_400_000);
  if (!old.length) return 0;
  await env.FILES.delete(old.map((o) => `t/${o.id}`));
  await env.DB.batch(old.map((o) => env.DB.prepare("DELETE FROM attachments WHERE id = ?").bind(o.id)));
  return old.length;
}
