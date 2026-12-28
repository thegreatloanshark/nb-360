/**
 * Builds the catalog change-log PDF on the server (never in the browser). Ported from the catalog site's
 * api/_lib/change-log-pdf.js. The PDF is locked against editing (AES-256, a random owner password nobody keeps)
 * and carries the report ID and the SHA-256 fingerprint of its last entry, so any copy can be checked against
 * Supabase and the original reproduced.
 */
// @ts-expect-error pdfkit's browser build has no type declarations; it needs no file system (fonts are passed in).
import PDFDocument from "pdfkit"; // the Worker build resolves its browser build: no file system needed
import FONT_DATA from "./fonts/DejaVuSans.ttf";
import FONT_BOLD_DATA from "./fonts/DejaVuSans-Bold.ttf";

const FONT = FONT_DATA as ArrayBuffer, FONT_BOLD = FONT_BOLD_DATA as ArrayBuffer;
const randomHex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
function concat(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) (out.set(p, o), (o += p.length));
  return out;
}

const LABELS = { payoutT1: 'Payout', applicableCities: 'Cities', paymentType: 'Payment basis', conditions: 'Conditions',
  distilledConditions: 'Conditions (short)', loginProcess: 'Login process', payoutCapping: 'Capping', clawback: 'Clawback',
  payoutTimeline: 'Payout timeline', grossNet: 'Gross/Net', productType: 'Product', variant: 'Variant', code: 'Code',
  institutionName: 'Bank', topSlabLoanVal: 'Top slab', catalogDirective: 'Catalog status', productGroup: 'Product group', id: 'Row ID' };
const KEY_FIELDS = ['payoutT1', 'applicableCities', 'paymentType', 'grossNet', 'payoutTimeline', 'conditions', 'catalogDirective'];
const INK = '#0e0e11', MUTED = '#6b6b76', LINE = '#e6e6ea', RED = '#c00000', GREEN = '#0b6b33', AMBER = '#8a5200';

const ist = (iso: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric',
  hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(new Date(iso)) + ' IST';
const text = (v: unknown) => { const t = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return t.trim() ? t : '(blank)'; };

// report: { reportId, from, to, since, generatedAt, entries:[raw log rows], chain:{entries, ok, first_bad_id, head_id, head_hash}, regenerated }
export function buildChangeLogPdf(report: any): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4', margins: { top: 48, bottom: 56, left: 44, right: 44 }, bufferPages: true, font: FONT,
      pdfVersion: '1.7ext3', ownerPassword: randomHex(24),
      permissions: { printing: 'highResolution', modifying: false, copying: true, annotating: false, fillingForms: false,
        contentAccessibility: true, documentAssembly: false },
      info: { Title: `Catalog change log ${report.reportId}`, Author: 'NoBroker Loans catalog server', Creator: 'NB 360 /catalog/api/catalog-changes',
        Subject: `Server-generated from the Supabase change log. Entries ${report.from ?? '-'} to ${report.to ?? '-'}.`,
        Keywords: `report:${report.reportId} fingerprint:${report.fingerprint || 'none'}` }
    });
    doc.registerFont('r', FONT); doc.registerFont('b', FONT_BOLD);
    const chunks: Uint8Array[] = []; doc.on('data', (c: Uint8Array) => chunks.push(c)); doc.on('end', () => resolve(concat(chunks))); doc.on('error', reject);
    const W = doc.page.width - doc.page.margins.left - doc.page.margins.right, L = doc.page.margins.left;
    const room = (h: number) => { if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage(); };
    // One "Label:  value" line; the value wraps in its own column.
    const field = (label: string, writeValue: () => void) => {
      room(24);
      const y = doc.y + 2;
      doc.font('b').fontSize(9).fillColor('#3a3a42').text(label + ':', L + 10, y, { width: 108 });
      const afterLabel = doc.y;
      doc.font('r').fontSize(9); doc.x = L + 122; doc.y = y; writeValue();
      doc.y = Math.max(doc.y, afterLabel); doc.x = L;
    };

    // Title
    doc.font('b').fontSize(9).fillColor(RED).text('NOBROKER LOANS · SERVER-GENERATED RECORD', L, doc.y, { characterSpacing: 1 });
    doc.moveDown(0.2).font('b').fontSize(20).fillColor(INK).text('Catalog change log');
    doc.font('r').fontSize(10).fillColor(MUTED).text('Every change the BA team sheet sync made to the NoBroker catalog, as recorded in Supabase.');
    doc.moveDown(0.8);

    // Proof box
    const c = report.chain || {};
    const rows: [string, string][] = [
      ['Report ID', report.reportId],
      ['Entries', report.entries.length ? `${report.entries.length} (log entries #${report.from} to #${report.to})` : 'None in this period'],
      ['Period', report.since ? `${ist(report.since)} to ${ist(report.generatedAt)}` : `Everything logged, up to ${ist(report.generatedAt)}`],
      ['Generated', `${ist(report.generatedAt)} (${report.generatedAt})${report.regenerated ? ' · reproduced from the log for verification' : ''}`],
      ['Fingerprint', report.fingerprint || '—'],
      ['Chain check', c.ok ? `Passed: all ${c.entries} log entries since logging started verified unchanged` : `FAILED at entry #${c.first_bad_id}: the log does not match its hashes`]
    ];
    const boxTop = doc.y; doc.y += 10;
    rows.forEach(([k, v]) => {
      const y = doc.y;
      doc.font('b').fontSize(9).fillColor(MUTED).text(k.toUpperCase(), L + 12, y, { width: 90 });
      doc.font(k === 'Fingerprint' ? 'b' : 'r').fontSize(k === 'Fingerprint' ? 8.5 : 10).fillColor(k === 'Chain check' ? (c.ok ? GREEN : RED) : INK)
        .text(v, L + 108, y, { width: W - 120 });
      doc.y = Math.max(doc.y, y + 14) + 3;
    });
    doc.y += 4;
    doc.font('r').fontSize(8.5).fillColor(MUTED).text(
      'How this record is protected: entries are written by a database trigger on every sync with the database clock as the time. ' +
      'The log is append-only: entries cannot be edited or deleted, by the website or by the sync key. Each entry carries a SHA-256 ' +
      'hash of its content and of the entry before it, so changing any past entry breaks every hash after it. This PDF is produced ' +
      'by the server, not the browser, and is locked against editing. The fingerprint is the hash of the last entry in this report: ' +
      'it seals every entry up to that point. Entry numbers can skip (an aborted sync uses up numbers); the hash chain, not the numbering, shows nothing is missing. To check a copy, open the catalog change log on the website, choose “Verify a PDF”, ' +
      'and enter the report ID and fingerprint; the site checks them against Supabase and can reproduce this report.',
      L + 12, doc.y, { width: W - 24, lineGap: 1.5 });
    const boxBottom = doc.y + 10;
    doc.save().lineWidth(1).strokeColor(c.ok ? '#bfe9cf' : '#ffb3b3').roundedRect(L, boxTop, W, boxBottom - boxTop, 8).stroke().restore();
    doc.y = boxBottom + 16;

    if (!report.entries.length) doc.font('r').fontSize(11).fillColor(MUTED).text('No changes were logged in this period.', L);

    // Entries, newest first
    let day = '';
    for (const e of report.entries) {
      const ref = e.new_row || e.old_row || {};
      const dayKey = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(e.changed_at));
      if (dayKey !== day) {
        room(60); day = dayKey;
        doc.moveDown(0.4).font('b').fontSize(10).fillColor(INK).text(dayKey.toUpperCase(), L, doc.y, { characterSpacing: 0.6 });
        doc.moveTo(L, doc.y + 2).lineTo(L + W, doc.y + 2).lineWidth(0.8).strokeColor(LINE).stroke(); doc.y += 8;
      }
      room(70);
      const type = e.op === 'INSERT' ? 'NEW ROW' : e.op === 'DELETE' ? 'REMOVED' : 'EDITED';
      const color = e.op === 'INSERT' ? GREEN : e.op === 'DELETE' ? RED : AMBER;
      const top = doc.y;
      doc.font('b').fontSize(8).fillColor(color).text(type, L + 10, top, { continued: true })
        .fillColor(MUTED).font('r').text(`   #${e.id} · ${ist(e.changed_at)}`);
      doc.font('b').fontSize(10.5).fillColor(INK).text(text(ref.institutionName), L + 10, doc.y + 1, { width: W - 20, continued: true })
        .font('r').fillColor('#3a3a42').text('  ' + [ref.productType, ref.variant, ref.code].filter((v: unknown) => String(v || '').trim()).join(' · '));
      doc.fontSize(9);
      if (e.op === 'UPDATE') {
        for (const f of (e.changed_fields || []) as string[]) {
          field((LABELS as Record<string, string>)[f] || f, () => doc.fillColor(RED).text(text((e.old_row || {})[f]), { width: W - 132, continued: true })
            .fillColor(MUTED).text('  →  ', { continued: true }).fillColor(GREEN).text(text((e.new_row || {})[f])));
        }
      } else {
        const row = e.op === 'INSERT' ? e.new_row : e.old_row;
        for (const f of KEY_FIELDS) {
          if (!String((row || {})[f] ?? '').trim()) continue;
          field((LABELS as Record<string, string>)[f] || f, () => doc.fillColor(INK).text(text(row[f]), { width: W - 132 }));
        }
      }
      doc.font('r').fontSize(7).fillColor(MUTED).text(`Product ID ${e.product_id} · entry hash ${e.row_hash || '—'}`, L + 10, doc.y + 3, { width: W - 20 });
      doc.moveTo(L + 2, top).lineTo(L + 2, doc.y).lineWidth(2.5).strokeColor(color).stroke();
      doc.y += 10;
    }

    // Footer on every page
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(range.start + i);
      const bottom = doc.page.margins.bottom; doc.page.margins.bottom = 0;
      doc.font('r').fontSize(7).fillColor(MUTED).text(
        `Report ${report.reportId} · fingerprint ${(report.fingerprint || '—').slice(0, 16)}… · server-generated, do not trust edited copies · page ${i + 1} of ${range.count}`,
        L, doc.page.height - 34, { width: W, align: 'center', lineBreak: false });
      doc.page.margins.bottom = bottom;
    }
    doc.end();
  });
}

