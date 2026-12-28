/**
 * The catalog change log, read from Supabase (public.catalog_changes, filled by a trigger on catalog_products and
 * hash-chained). Ported from the catalog site's api/catalog-changes.js. Read-only: never writes to Supabase.
 *   summary: net change per product since a time.  log: every entry, newest first, 200 a page.
 *   pdf: the log as a server-generated, edit-locked PDF.  verify: a PDF's report ID and fingerprint checked against Supabase.
 */
import { type Supa, supabaseGet } from "./supabase";
import { buildChangeLogPdf } from "./changeLogPdf";

type Body = Record<string, any>;

const COLUMNS = ['institutionName', 'code', 'grossNet', 'productType', 'variant', 'payoutTimeline', 'applicableCities',
  'conditions', 'distilledConditions', 'loginProcess', 'paymentType', 'topSlabLoanVal', 'payoutT1', 'payoutCapping',
  'clawback', 'catalogDirective'];
const IGNORE = new Set(['id', 'sourceRow', 'productGroup']); // row moves and derived values are not catalog changes
export const EXCLUDED = /(?:not\s+to|do\s+not)\s+include\s+in\s+catalog/i;
const PAGE = 1000, MAX_ROWS = 20000, MAX_DAYS = 366, LOG_PAGE = 200, PDF_MAX = 5000;
const RAW = 'id,changed_at,op,product_id,changed_fields,old_row,new_row,prev_hash,row_hash';

const visible = (row: any) => !!row && !Object.values(row).some(v => typeof v === 'string' && EXCLUDED.test(v));
const pick = (row: any) => { const o: any = {}; if (row) COLUMNS.forEach(k => { if (row[k] !== undefined) o[k] = row[k] ?? ''; }); return o; };
const same = (a: unknown, b: unknown) => String(a ?? '').trim() === String(b ?? '').trim();
const label = (row: any) => ({ bank: row.institutionName || '', code: row.code || '', product: row.productType || '', variant: row.variant || '' });

async function trackingStart(s: Supa) {
  const first = await supabaseGet<any>(s, 'catalog_changes?select=changed_at&order=changed_at.asc&limit=1');
  return Array.isArray(first) && first[0] ? first[0].changed_at : null;
}

export async function changeSummary(s: Supa, body: Body, now: Date) {
  let since = new Date(typeof body.since === 'string' ? body.since : '');
  if (isNaN(+since)) since = new Date(+now - 30 * 864e5);
  const floor = new Date(+now - MAX_DAYS * 864e5);
  if (since < floor) since = floor;
  if (since > now) since = now;

  const trackingSince = await trackingStart(s);
  const rows: any[] = [];
  for (;;) {
    const batch = await supabaseGet<any>(s, 'catalog_changes?select=changed_at,op,product_id,old_row,new_row' +
      `&changed_at=gt.${encodeURIComponent(since.toISOString())}&order=changed_at.asc,id.asc&limit=${PAGE}&offset=${rows.length}`);
    if (!Array.isArray(batch)) throw new Error('Invalid change log response');
    rows.push(...batch);
    if (batch.length < PAGE || rows.length >= MAX_ROWS) break;
  }

  // Collapse every log entry for a product into one net change: state before the window vs now.
  const byId = new Map<any, any>();
  for (const r of rows) {
    let e = byId.get(r.product_id);
    if (!e) { e = { id: r.product_id, before: r.op === 'INSERT' ? null : r.old_row, after: null, at: r.changed_at }; byId.set(r.product_id, e); }
    e.after = r.op === 'DELETE' ? null : r.new_row;
    e.at = r.changed_at;
  }

  const changes: any[] = [];
  for (const e of byId.values()) {
    const was = visible(e.before) ? e.before : null, is = visible(e.after) ? e.after : null;
    if (!was && !is) continue;
    const base = { id: e.id, at: e.at, ...label(is || was) };
    if (!was) { changes.push({ ...base, type: 'added', after: pick(is) }); continue; }
    if (!is) { changes.push({ ...base, type: 'removed', before: pick(was) }); continue; }
    const fields = COLUMNS.filter(k => !IGNORE.has(k) && !same(was[k], is[k]));
    if (!fields.length) continue;
    const before: any = {}, after: any = {};
    fields.forEach((k) => { before[k] = was[k] ?? ''; after[k] = is[k] ?? ''; });
    changes.push({ ...base, type: 'updated', fields, before, after });
  }
  changes.sort((a, b) => a.bank.localeCompare(b.bank) || a.product.localeCompare(b.product) || a.code.localeCompare(b.code));
  return { since: since.toISOString(), until: now.toISOString(), trackingSince, truncated: rows.length >= MAX_ROWS, changes };
}

export async function changeLog(s: Supa, body: Body, now: Date) {
  const days = Number.isFinite(+body.days) ? Math.max(0, Math.min(MAX_DAYS, Math.floor(+body.days))) : 30;
  const since = days ? new Date(+now - days * 864e5) : null;
  const before = Number.isSafeInteger(+body.before) && +body.before > 0 ? +body.before : null;

  const trackingSince = await trackingStart(s);
  let path = `catalog_changes?select=id,changed_at,op,product_id,changed_fields,old_row,new_row&order=id.desc&limit=${LOG_PAGE + 1}`;
  if (since) path += `&changed_at=gt.${encodeURIComponent(since.toISOString())}`;
  if (before) path += `&id=lt.${before}`;
  const rows = await supabaseGet<any>(s, path);
  if (!Array.isArray(rows)) throw new Error('Invalid change log response');
  const page = rows.slice(0, LOG_PAGE);

  const entries: any[] = [];
  for (const r of page) {
    const ref = r.new_row || r.old_row || {};
    const type = r.op === 'INSERT' ? 'added' : r.op === 'DELETE' ? 'removed' : 'updated';
    const e: any = { seq: r.id, at: r.changed_at, type, product_id: r.product_id, ...label(ref), hidden: !visible(ref) };
    if (type === 'updated') {
      const fields = COLUMNS.filter(k => !IGNORE.has(k) && !same((r.old_row || {})[k], (r.new_row || {})[k]));
      if (!fields.length) continue; // only derived columns moved
      e.fields = fields.map(k => ({ field: k, before: (r.old_row || {})[k] ?? '', after: (r.new_row || {})[k] ?? '' }));
      // A rename of the bank, product or code shows the old label too.
      const old = label(r.old_row || {});
      if (old.bank !== e.bank || old.code !== e.code || old.product !== e.product || old.variant !== e.variant) e.was = old;
    } else {
      e.row = pick(type === 'added' ? r.new_row : r.old_row);
    }
    entries.push(e);
  }
  return {
    since: since ? since.toISOString() : null, trackingSince, entries,
    next: rows.length > LOG_PAGE && page.length ? page[page.length - 1].id : null
  };
}

const wholeNumber = (v: any) => (Number.isSafeInteger(+v) && +v > 0 ? +v : null);
async function chainCheck(s: Supa) {
  const r = await supabaseGet<any>(s, 'rpc/verify_catalog_changes');
  const row = Array.isArray(r) ? r[0] : r;
  if (!row || typeof row.ok !== 'boolean') throw new Error('Invalid chain check response');
  return row;
}
async function rawEntries(s: Supa, filter: string) {
  const rows: any[] = [];
  for (;;) {
    const batch = await supabaseGet<any>(s, `catalog_changes?select=${RAW}${filter}&order=id.desc&limit=${PAGE}&offset=${rows.length}`);
    if (!Array.isArray(batch)) throw new Error('Invalid change log response');
    rows.push(...batch);
    if (batch.length < PAGE || rows.length >= PDF_MAX) break;
  }
  return rows.slice(0, PDF_MAX);
}

export async function changeLogPdf(s: Supa, body: Body, now: Date) {
  const from = wholeNumber(body.from), to = wholeNumber(body.to);
  let since: Date | null = null, filter: string;
  if (from && to && from <= to) filter = `&id=gte.${from}&id=lte.${to}`;
  else {
    const days = Number.isFinite(+body.days) ? Math.max(0, Math.min(MAX_DAYS, Math.floor(+body.days))) : 30;
    since = days ? new Date(+now - days * 864e5) : null;
    filter = since ? `&changed_at=gt.${encodeURIComponent(since.toISOString())}` : "";
  }
  const [entries, chain] = await Promise.all([rawEntries(s, filter), chainCheck(s)]);
  const first = entries.length ? entries[entries.length - 1].id : null, last = entries.length ? entries[0].id : null;
  const reportId = entries.length ? `CL-${first}-${last}` : `CL-EMPTY-${chain.head_id || 0}`;
  const file = await buildChangeLogPdf({ reportId, from: first, to: last, since: since && since.toISOString(), generatedAt: now.toISOString(),
    entries, chain, fingerprint: entries.length ? entries[0].row_hash : chain.head_hash, regenerated: !!(from && to) });
  return { reportId, file };
}

export async function verifyReport(s: Supa, body: Body) {
  const m = /^CL-(\d+)-(\d+)$/i.exec(String(body.report || '').trim());
  const fingerprint = String(body.fingerprint || '').trim().toLowerCase();
  if (!m || !/^[0-9a-f]{64}$/.test(fingerprint)) return { valid: false, reason: 'Enter the report ID (CL-…) and the full 64-character fingerprint printed on the PDF.' };
  const from = +m[1], to = +m[2];
  if (from > to) return { valid: false, reason: 'This report ID does not exist.' };
  const [rows, count, chain] = await Promise.all([
    supabaseGet<any>(s, `catalog_changes?select=id,row_hash&id=eq.${to}`),
    supabaseGet<any>(s, `catalog_changes?select=id&id=gte.${from}&id=lte.${to}&limit=${PDF_MAX + 1}`),
    chainCheck(s)]);
  const base = { reportId: `CL-${from}-${to}`, from, to, entries: Array.isArray(count) ? count.length : 0, chainOk: chain.ok };
  if (!Array.isArray(rows) || !rows[0]) return { ...base, valid: false, reason: 'No such report: the log has no entry with that number.' };
  if (!chain.ok) return { ...base, valid: false, reason: `The log in Supabase fails its own hash check at entry #${chain.first_bad_id}.` };
  if (rows[0].row_hash !== fingerprint) return { ...base, valid: false, reason: 'The fingerprint does not match the log. This copy is not genuine or was altered.' };
  return { ...base, valid: true };
}

