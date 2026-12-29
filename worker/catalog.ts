/**
 * The bank catalog: payout conditions per bank and product, as the NB Catalog publishes them. The source is the
 * catalog's Supabase feed (catalog_products, filled from the BA team's Core Sheet). NB 360 copies it every 15
 * minutes with a read-only server key and never edits it. Staff read it in Bank rules, VHs in VH360, and DSAs on
 * their VH's help link. Rows marked "Not to include in catalog" are left out, as on the catalog site.
 */
import { noteCatalogChanges } from "./branding";
import { type Ctx, type Env, UserError, all, requireTicketUser } from "./api";
import { canEditBanks } from "./banks";
import finwizz from "./payoutCatalog/data/finwizz-data.json";
import vehicle from "./payoutCatalog/data/vehicle-data.json";

const COLUMNS = [
  "id", "sourceRow", "institutionName", "code", "grossNet", "productType", "variant", "productGroup", "payoutTimeline",
  "applicableCities", "conditions", "distilledConditions", "loginProcess", "paymentType", "topSlabLoanVal", "payoutT1",
  "payoutCapping", "clawback", "catalogDirective",
] as const;
const EXCLUDED = /(?:not\s+to|do\s+not)\s+include\s+in\s+catalog/i;
const PAGE = 500;
const institutionKey = (name: string) => name.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const s = (v: unknown, max = 4000) => (v == null ? "" : String(v)).trim().slice(0, max);
/** "-", "NA" and "N/A" in the sheet mean nothing to say. */
const said = (v: string) => (/^(-+|n\/?a|nil|none)$/i.test(v.trim()) ? "" : v);

type Source = Record<(typeof COLUMNS)[number], unknown>;

/** The read key: CATALOG_SUPABASE_SECRET_KEY, or SUPABASE_SECRET_KEY as set on the nb360 Worker. */
const catalogKey = (env: Env) => env.CATALOG_SUPABASE_SECRET_KEY || env.SUPABASE_SECRET_KEY || "";

async function supabase(env: Env, path: string) {
  const r = await fetch(`${env.CATALOG_SUPABASE_URL!.replace(/\/+$/, "")}/rest/v1/${path}`, {
    headers: { apikey: catalogKey(env), authorization: `Bearer ${catalogKey(env)}`, accept: "application/json" },
  });
  if (!r.ok) throw new Error(`catalog feed ${r.status}`);
  return r.json();
}

/** Copy the catalog into D1. Returns how many products it holds, or null when the feed isn't set up. */
export async function syncCatalog(env: Env): Promise<number | null> {
  if (!env.CATALOG_SUPABASE_URL || !catalogKey(env)) return null;
  const rows: Source[] = [];
  for (let page = 0; page < 40; page++) {
    const batch = (await supabase(env, `catalog_products?select=${COLUMNS.join(",")}&order=sourceRow.asc,id.asc&limit=${PAGE}&offset=${rows.length}`)) as Source[];
    if (!Array.isArray(batch)) throw new Error("catalog feed: not a list");
    rows.push(...batch);
    if (batch.length < PAGE) break;
  }
  const classes = new Map<string, string>();
  try {
    const cls = (await supabase(env, "catalog_institution_classes?select=institution_key,institution_class&limit=5000")) as { institution_key: string; institution_class: string }[];
    for (const c of cls) classes.set(c.institution_key, c.institution_class);
  } catch (e) {
    console.error("catalog classes", e);
  }
  let syncedAt = 0;
  try {
    const meta = (await supabase(env, "catalog_metadata?select=metadata&catalog_key=eq.main&limit=1")) as { metadata?: { syncedAt?: string } }[];
    syncedAt = Date.parse(meta[0]?.metadata?.syncedAt ?? "") || 0;
  } catch (e) {
    console.error("catalog metadata", e);
  }
  const keep = rows.filter((r) => s(r.id) && s(r.institutionName) && !Object.values(r).some((v) => typeof v === "string" && EXCLUDED.test(v)));
  // A feed that comes back empty is a fault upstream: keep what NB 360 already has.
  if (!keep.length) throw new Error("catalog feed: no products");
  const insert = env.DB.prepare(
    `INSERT INTO catalog_products (id, source_row, institution, institution_class, code, gross_net, product_type, variant, product_group, payout_timeline,
       cities, conditions, distilled, login_process, payment_type, top_slab, payout, capping, clawback) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  await env.DB.batch([
    env.DB.prepare("DELETE FROM catalog_products"),
    ...keep.map((r) =>
      insert.bind(
        s(r.id, 200), Number(r.sourceRow) || 0, s(r.institutionName, 200), classes.get(institutionKey(s(r.institutionName))) ?? "", s(r.code, 100),
        s(r.grossNet, 40), s(r.productType, 120), s(r.variant, 120), s(r.productGroup, 40), s(r.payoutTimeline, 400), s(r.applicableCities, 2000),
        said(s(r.conditions)), said(s(r.distilledConditions)), said(s(r.loginProcess, 2000)), s(r.paymentType, 40), said(s(r.topSlabLoanVal, 200)),
        s(r.payoutT1, 60), said(s(r.payoutCapping, 200)), said(s(r.clawback, 2000)),
      ),
    ),
    env.DB.prepare("UPDATE sync_state SET value = ? WHERE key = 'catalog_copied'").bind(Date.now()),
    env.DB.prepare("UPDATE sync_state SET value = ? WHERE key = 'catalog_source_synced'").bind(syncedAt),
  ]);
  // A lender's payout or conditions changed: flag its delivered creatives to the Brand lead.
  await noteCatalogChanges(env).catch((e) => console.error("catalog changes", e));
  return keep.length;
}

type Row = {
  id: string; institution: string; institution_class: string; code: string; gross_net: string; product_type: string; variant: string; product_group: string;
  payout_timeline: string; cities: string; conditions: string; distilled: string; login_process: string; payment_type: string; top_slab: string;
  payout: string; capping: string; clawback: string;
};

/** The whole catalog, one entry per bank with its products, in the sheet's order. Same for staff, VHs and DSAs. */
export async function catalogView(env: Env) {
  const rows = await all<Row>(env, "SELECT * FROM catalog_products ORDER BY institution COLLATE NOCASE, source_row, id");
  const banks: { bank: string; kind: string; products: ReturnType<typeof product>[] }[] = [];
  for (const r of rows) {
    const last = banks[banks.length - 1];
    if (last && last.bank === r.institution) last.products.push(product(r));
    else banks.push({ bank: r.institution, kind: r.institution_class, products: [product(r)] });
  }
  const at = await all<{ key: string; value: number }>(env, "SELECT key, value FROM sync_state WHERE key IN ('catalog_copied', 'catalog_source_synced')");
  const get = (k: string) => at.find((x) => x.key === k)?.value || null;
  return { banks, products: rows.length, copiedAt: get("catalog_copied"), sourceSyncedAt: get("catalog_source_synced") };
}
function product(r: Row) {
  return {
    id: r.id,
    product: r.product_type,
    variant: r.variant && r.variant !== r.product_type ? r.variant : "",
    group: r.product_group,
    code: r.code,
    payout: r.payout,
    grossNet: r.gross_net,
    capping: r.capping,
    topSlab: r.top_slab,
    paymentType: r.payment_type,
    timeline: r.payout_timeline,
    cities: r.cities,
    summary: r.distilled,
    conditions: r.conditions,
    login: r.login_process,
    clawback: r.clawback,
  };
}


// ---------- Bank rules: payout, location and full conditions for every lender (staff only) ----------

type RuleItem = { product: string; payout: string; location: string; conditions: string };
type RuleBank = { bank: string; source: "NoBroker" | "3rd party" | "CarDekho"; kind: string; items: RuleItem[] };
const lines = (...parts: (string | false | null | undefined)[]) => parts.map((x) => (x ? String(x).trim() : "")).filter(Boolean).join("\n\n");
const str = (v: unknown) => (v == null ? "" : String(v)).trim();

/** One list across the three catalogs: the NoBroker catalog (copied from Supabase), 3rd party (FinWizz) and CarDekho vehicle loans. */
async function bankRules(env: Env): Promise<RuleBank[]> {
  const out: RuleBank[] = [];
  const add = (bank: string, source: RuleBank["source"], kind: string, item: RuleItem) => {
    const name = bank.trim();
    const last = out.find((b) => b.source === source && b.bank.toLowerCase() === name.toLowerCase());
    if (last) last.items.push(item);
    else out.push({ bank: name, source, kind, items: [item] });
  };
  // NoBroker catalog
  const rows = await all<Row>(env, "SELECT * FROM catalog_products ORDER BY institution COLLATE NOCASE, source_row, id");
  for (const r of rows) {
    add(r.institution, "NoBroker", r.institution_class, {
      product: [r.product_type, r.variant && r.variant !== r.product_type ? r.variant : ""].filter(Boolean).join(" · "),
      payout: [r.payout || "—", r.gross_net && r.gross_net.toLowerCase(), r.payment_type].filter(Boolean).join(" · "),
      location: r.cities,
      conditions: lines(r.conditions || r.distilled, r.top_slab && `Top slab: ${r.top_slab}`, r.capping && `Capping: ${r.capping}`,
        r.payout_timeline && `When paid: ${r.payout_timeline}`, r.clawback && `Clawback: ${r.clawback}`),
    });
  }
  // 3rd party (FinWizz)
  for (const r of (finwizz as { records: Record<string, unknown>[] }).records) {
    add(str(r.institutionName), "3rd party", "", {
      product: [str(r.productType), str(r.variant), str(r.mode)].filter(Boolean).join(" · "),
      payout: [str(r.productPayout) || "—", str(r.grossNet).toLowerCase(), str(r.paymentType)].filter(Boolean).join(" · "),
      location: str(r.applicableCities),
      conditions: lines(str(r.conditions), str(r.payoutTimeline) && `When paid: ${str(r.payoutTimeline)}`),
    });
  }
  // CarDekho vehicle loans: new car (one table per bank) and used car (one table per group)
  type Section = { title: string; headers: string[]; rows: string[][]; notes?: string[] };
  const v = vehicle as unknown as { newCar: Section[]; usedCar: Section[]; usedCarNotes?: string[]; newCarPeriod?: string; usedCarPeriod?: string };
  const band = (headers: string[], row: string[]) =>
    headers.map((h, i) => (i === 0 || /conditions/i.test(h) || !str(row[i]) ? "" : `${h}: ${str(row[i])}`)).filter(Boolean).join(" · ");
  for (const s of v.newCar) {
    const ref = s.headers.findIndex((h) => /conditions/i.test(h));
    for (const row of s.rows) {
      add(str(row[0]) || s.title, "CarDekho", "", {
        product: "New car loan",
        payout: band(s.headers, row),
        location: "",
        conditions: lines(...(s.notes ?? []).filter((n) => ref < 0 || !str(row[ref]) || n.startsWith(str(row[ref])) || s.rows.length === 1), v.newCarPeriod && `Scheme: ${v.newCarPeriod}`),
      });
    }
  }
  for (const s of v.usedCar) {
    for (const row of s.rows) {
      add(str(row[0]), "CarDekho", "", {
        product: `Used car loan (${s.title})`,
        payout: band(s.headers, row),
        location: "",
        conditions: lines(...(s.notes ?? []), ...(v.usedCarNotes ?? []), v.usedCarPeriod && `Scheme: ${v.usedCarPeriod}`),
      });
    }
  }
  return out.sort((a, b) => a.bank.localeCompare(b.bank, "en", { sensitivity: "base" }) || a.source.localeCompare(b.source));
}

export const catalogHandlers = {
  /** Bank rules: payout, location and full conditions for every lender in the three catalogs. NB 360 staff only (not VHs or DSAs). */
  "catalog.rules": async (ctx: Ctx, _a: Record<string, never> = {}) => {
    await requireTicketUser(ctx);
    const at = await all<{ value: number }>(ctx.env, "SELECT value FROM sync_state WHERE key = 'catalog_source_synced'");
    return { banks: await bankRules(ctx.env), sourceSyncedAt: at[0]?.value || null };
  },
  "catalog.list": async (ctx: Ctx, _a: Record<string, never> = {}) => {
    const { me } = await requireTicketUser(ctx);
    return { ...(await catalogView(ctx.env)), canRefresh: canEditBanks(me) && !ctx.viewAs, feedSet: !!(ctx.env.CATALOG_SUPABASE_URL && catalogKey(ctx.env)) };
  },
  "catalog.refresh": async (ctx: Ctx, _a: Record<string, never> = {}) => {
    const { me } = await requireTicketUser(ctx);
    if (!canEditBanks(me) || ctx.viewAs) throw new UserError("Only Banking Alliance and super admins can refresh the catalog.");
    const n = await syncCatalog(ctx.env).catch((e) => {
      console.error("catalog refresh", e);
      throw new UserError("The catalog feed didn't answer. NB 360 keeps the last copy; try again later.");
    });
    if (n === null) throw new UserError("The catalog feed isn't set up on NB 360 yet.");
    return { products: n };
  },
};
