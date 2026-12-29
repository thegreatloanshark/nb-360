/**
 * The payout catalog inside NB 360 (Bank rules → Payout catalog), moved from the catalog site
 * (nbloans-catalog.vercel.app). The page itself is static, under /catalog/ (public/catalog, served as Worker
 * static assets); everything it reads comes through here and needs an NB 360 sign-in:
 *
 *   GET  /catalog/api/catalog          the NoBroker catalog from Supabase (staff who can open Bank rules)
 *   GET  /catalog/finwizz-data.json    the FinWizz / 3rd party catalog          (same)
 *   GET  /catalog/vehicle-data.json    the CarDekho vehicle loans catalog       (same)
 *   GET  /catalog/vehicle-pdf-terms.json                                        (same)
 *   POST /catalog/api/download-auth    may this person download PDFs? Yes, for everyone who can browse; canViewChanges for super admins
 *   POST /catalog/api/catalog-changes  change summary, full log, log PDF, verify (super admins only)
 *   GET  /catalog/api/me               the signed-in person's name and whether they may download
 *   POST /catalog/api/stamp            name, IP and server time printed on a downloaded PDF; logged in NB 360's audit log
 *
 * Everyone who can browse may download, after agreeing to the IP stamp (29 Dec 2026). The change log stays for super admins.
 */
import { type Env, requireTicketUser } from "../api";
import { audit } from "../settings";
import { type CatalogEnv, supabaseGet, supabaseSettings } from "./supabase";
import { EXCLUDED, changeLog, changeLogPdf, changeSummary, verifyReport } from "./changes";
import finwizz from "./data/finwizz-data.json";
import vehicle from "./data/vehicle-data.json";
import vehicleTerms from "./data/vehicle-pdf-terms.json";

type Req = { req: Request; env: Env & CatalogEnv; email: string | null };

const COLUMNS = [
  "id", "sourceRow", "institutionName", "code", "grossNet", "productType", "variant",
  "productGroup", "payoutTimeline", "applicableCities", "conditions", "distilledConditions",
  "loginProcess", "paymentType", "topSlabLoanVal", "payoutT1", "payoutCapping", "clawback",
  "catalogDirective",
];
const PAGE = 500, MAX_PAGES = 40;

const json = (body: unknown, status = 200, cache = "no-store") =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": cache, "x-content-type-options": "nosniff" } });

// Same key the Apps Script category sync stores: lower case, & -> and, punctuation and spaces collapsed.
const institutionKey = (name: unknown) => String(name || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const excluded = (row: Record<string, unknown>) => Object.values(row).some((v) => typeof v === "string" && EXCLUDED.test(v));

/** Anyone who can open Bank rules can browse the catalog. Throws (as a 403 below) for everyone else. */
async function viewer(r: Req) {
  const { me } = await requireTicketUser({ env: r.env, email: r.email });
  return me;
}

async function readCatalog(r: Req) {
  const s = supabaseSettings(r.env);
  if (!s) {
    console.error("catalog: CATALOG_SUPABASE_URL / CATALOG_SUPABASE_SECRET_KEY not set");
    return json({ error: "Catalog service is not configured." }, 503);
  }
  try {
    const rows: Record<string, unknown>[] = [];
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) throw new Error("Catalog exceeds page limit");
      const batch = await supabaseGet<Record<string, unknown>[]>(s, `catalog_products?select=${COLUMNS.join(",")}&order=sourceRow.asc,id.asc&limit=${PAGE}&offset=${rows.length}`);
      if (!Array.isArray(batch)) throw new Error("Invalid products response");
      rows.push(...batch);
      if (batch.length < PAGE) break;
    }
    const meta = await supabaseGet<{ metadata?: Record<string, unknown> }[]>(s, "catalog_metadata?select=metadata&catalog_key=eq.main&limit=1");
    const metadata = (Array.isArray(meta) && meta[0]?.metadata) || {};
    let classes = new Map<string, string>();
    try {
      const c = await supabaseGet<{ institution_key: string; institution_class: string }[]>(s, "catalog_institution_classes?select=institution_key,institution_class&limit=5000");
      classes = new Map((Array.isArray(c) ? c : []).map((x) => [x.institution_key, x.institution_class]));
    } catch (e) {
      console.error("catalog: bank categories unavailable, using the page's rules:", (e as Error).message); // never fail the catalog for this
    }
    const records = rows.filter((x) => !excluded(x)).map((x) => {
      const cls = classes.get(institutionKey(x.institutionName));
      return cls ? { ...x, institutionClass: cls } : x;
    });
    if (!records.length) return json({ error: "Catalog has no products yet." }, 502);
    return json({ schemaVersion: metadata.schemaVersion || "", syncedAt: metadata.syncedAt || "", source: metadata.source || {}, records });
  } catch (e) {
    console.error("catalog failed:", (e as Error).message);
    return json({ error: "Catalog is temporarily unavailable." }, 502);
  }
}

async function changes(r: Req) {
  const s = supabaseSettings(r.env);
  if (!s) return json({ error: "Catalog service is not configured." }, 503);
  let body: Record<string, unknown> = {};
  try {
    body = ((await r.req.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return json({ error: "Invalid request." }, 400);
  }
  const mode = ["log", "pdf", "verify"].includes(String(body.mode)) ? String(body.mode) : "summary";
  const now = new Date();
  try {
    if (mode === "pdf") {
      const { reportId, file } = await changeLogPdf(s, body, now);
      return new Response(file, {
        headers: {
          "content-type": "application/pdf",
          "content-disposition": `attachment; filename="catalog-change-log-${reportId}.pdf"`,
          "x-report-id": reportId,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
      });
    }
    if (mode === "verify") return json(await verifyReport(s, body));
    return json(mode === "log" ? await changeLog(s, body, now) : await changeSummary(s, body, now));
  } catch (e) {
    const msg = String((e as Error)?.message || "");
    console.error("catalog-changes failed:", msg);
    if (/\b404\b/.test(msg)) return json({ error: "Change log is not set up yet.", setup: true }, 503);
    return json({ error: "Change log is temporarily unavailable." }, 502);
  }
}

const DATA: Record<string, unknown> = {
  "/catalog/finwizz-data.json": finwizz,
  "/catalog/vehicle-data.json": vehicle,
  "/catalog/vehicle-pdf-terms.json": vehicleTerms,
};

/** True when this Worker should answer the path from here (the rest of /catalog/ is static files). */
export const isCatalogApi = (path: string) => path.startsWith("/catalog/api/") || Object.hasOwn(DATA, path);

export async function catalogApi(req: Request, env: Env & CatalogEnv, email: string | null): Promise<Response> {
  const path = new URL(req.url).pathname;
  if (!email) return json({ error: "Sign in to NB 360 first." }, 401);
  const r: Req = { req, env, email };
  let me;
  try {
    me = await viewer(r);
  } catch (e) {
    return json({ error: (e as Error).message || "You do not have access to the catalog." }, 403);
  }
  if (Object.hasOwn(DATA, path)) return req.method === "GET" ? json(DATA[path]) : json({ error: "Not found." }, 404);
  const name = path.slice("/catalog/api/".length);
  if (name === "me") return json({ name: me.name, superAdmin: !!me.super_admin, canDownload: true });
  if (name === "catalog") return req.method === "GET" || req.method === "POST" ? readCatalog(r) : json({ error: "Not found." }, 404);
  if (req.method !== "POST") return json({ error: "Not found." }, 404);
  const superAdmin = !!me.super_admin;
  if (name === "download-auth") return json({ ok: true, canViewChanges: superAdmin });
  if (name === "stamp") {
    // Printed on the PDF next to the IP, and kept in NB 360's audit log. The page asks for it only after the IP consent box is ticked.
    let body: Record<string, unknown> = {};
    try {
      body = ((await req.json()) ?? {}) as Record<string, unknown>;
    } catch {
      /* an empty body is fine */
    }
    const ip = req.headers.get("cf-connecting-ip") || "Unavailable";
    const what = ({ main: "NoBroker catalog", finwizz: "3rd party catalog", vehicle: "Vehicle loans catalog" } as Record<string, string>)[String(body.catalog)] || "Payout catalog";
    await audit(env, { actor: me, action: "catalog.download", target: what, note: `PDF downloaded from IP ${ip}` }).catch((e) => console.error("catalog download audit", e));
    return json({ name: me.name, ip, timestamp: new Date().toISOString() });
  }
  if (!superAdmin) return json({ error: "Only a super admin can open the change log." }, 403);
  if (name === "catalog-changes") return changes(r);
  return json({ error: "Not found." }, 404);
}
