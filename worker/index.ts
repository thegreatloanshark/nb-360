/**
 * NB 360 on Cloudflare: this Worker serves the app (the built page, embedded at build time) and its API
 * (POST /api/<function>), and runs the hourly ticket escalation. People sign in with Clerk (the
 * "NB360" app, invite-only); every API call carries Clerk's short-lived session token, checked here.
 */
import { createRemoteJWKSet, jwtVerify } from "jose";
import {
  type Env,
  UserError,
  VIEW_AS_READS,
  escalateOverdue,
  noticeLateAck,
  noticeOverdue,
  handlers as ticketHandlers,
  peopleHandlers,
  profileHandlers,
  staffMayView,
  viewAsTarget,
} from "./api";
import { reportHandlers } from "./reports";
import { registerHandlers } from "./registers";
import { bankHandlers } from "./banks";
import { catalogHandlers, syncCatalog } from "./catalog";
import { brandingHandlers, brandingHourly, createveWebhook, dsaBrandingHandlers, vhBrandingHandlers } from "./branding";
import { financeHandlers, payoutsSync } from "./finance";
import { dsaHandlers, refMayView, vhHandlers, vhMayView } from "./dsa";
import { download, dropUnattached, upload } from "./files";
import { type Vh, signedInVh } from "./vhAuth";
import { settingsHandlers } from "./settings";
import { noticeUnassigned, routingHandlers, weeklySummary } from "./routing";
import { demoSeed } from "./demoSeed";
import { catalogApi, isCatalogApi } from "./payoutCatalog";

const handlers = { ...ticketHandlers, ...peopleHandlers, ...profileHandlers, ...settingsHandlers, ...routingHandlers, ...reportHandlers, ...registerHandlers, ...bankHandlers, ...catalogHandlers, ...brandingHandlers, ...financeHandlers };
// VH360 and the DSA help link: their tickets, plus Branding requests.
const vhAll = { ...vhHandlers, ...vhBrandingHandlers };
const dsaAll = { ...dsaHandlers, ...dsaBrandingHandlers };
import { ASSETS } from "./assets.gen";
import { directorySync, refuse, registersExport, ticketsExport } from "./directory";
import { vhDirectorySync } from "./vhDirectory";
import { nbLive } from "./nbLive";

/** The built page. Hashed files under /assets/ never change; anything else unknown is the app itself. */
function page(path: string) {
  // /dsa (status page) and /h/<code> (a VH's help link) are the DSA desk; /vh360 is the VHs' desk.
  const under = (p: string) => path === p || path.startsWith(`${p}/`);
  const entry = under("/dsa") || under("/h") ? "/dsa.html" : under("/vh360") ? "/vh.html" : "/index.html";
  const file = ASSETS[path] ?? ASSETS[entry];
  const immutable = path.startsWith("/assets/") && !!ASSETS[path];
  const body = file.b64 ? Uint8Array.from(atob(file.b64), (c) => c.charCodeAt(0)) : file.body;
  return new Response(body, {
    headers: {
      "content-type": file.type,
      "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      "x-content-type-options": "nosniff",
      "referrer-policy": "same-origin",
    },
  });
}

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

/** The signed-in email, from Clerk's session token. Null when there is none or it doesn't check out. */
async function signedInEmail(req: Request, env: Env): Promise<string | null> {
  if (env.DEV_EMAIL) return req.headers.get("x-dev-email") || env.DEV_EMAIL; // local development only
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token || !env.CLERK_ISSUER) return null;
  try {
    jwks ??= createRemoteJWKSet(new URL(`${env.CLERK_ISSUER}/.well-known/jwks.json`));
    const { payload } = await jwtVerify(token, jwks, { issuer: env.CLERK_ISSUER, clockTolerance: 5 });
    // The token must have been issued to this site (Clerk puts the page's origin in azp).
    const origin = new URL(req.url).origin;
    if (payload.azp && payload.azp !== origin) return null;
    return typeof payload.email === "string" ? payload.email.toLowerCase() : null;
  } catch (e) {
    console.warn("Clerk token rejected:", (e as Error).message);
    return null;
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

/** The public DSA form and status page: no sign-in; the ticket reference is the key. Rate limited per visitor. */
async function dsaApi(req: Request, env: Env, name: string): Promise<Response> {
  if (req.method !== "POST" || !Object.hasOwn(dsaAll, name)) return json({ error: "Not found." }, 404);
  const visitor = req.headers.get("cf-connecting-ip") ?? "local";
  if (env.DSA_LIMIT && !(await env.DSA_LIMIT.limit({ key: visitor })).success) {
    return json({ error: "Too many tries. Wait a minute and try again." }, 429);
  }
  let args: unknown = {};
  try {
    args = (await req.json()) ?? {};
  } catch {
    return json({ error: "Bad request." }, 400);
  }
  try {
    const fn = dsaAll[name as keyof typeof dsaAll] as (env: Env, a: unknown) => Promise<unknown>;
    return json({ data: await fn(env, args) });
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, 400);
    console.error("dsa", name, e);
    return json({ error: "Something went wrong. Try again." }, 500);
  }
}

/** VH360: a signed-in VH's calls (POST /vh-api/<name>). */
async function vhApi(req: Request, env: Env, name: string): Promise<Response> {
  if (req.method !== "POST" || !Object.hasOwn(vhAll, name)) return json({ error: "Not found." }, 404);
  const auth = await signedInVh(req, env);
  if ("refusal" in auth) return json({ error: auth.refusal }, 401);
  let args: unknown = {};
  try {
    args = (await req.json()) ?? {};
  } catch {
    return json({ error: "Bad request." }, 400);
  }
  try {
    const fn = vhAll[name as keyof typeof vhAll] as (ctx: { env: Env; vh: Vh }, a: unknown) => Promise<unknown>;
    return json({ data: await fn({ env, vh: auth.vh }, args) });
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, 400);
    console.error("vh", name, e);
    return json({ error: "Something went wrong. Try again." }, 500);
  }
}

/** GET /files/<id>: a DSA sends x-ref (the ticket's reference), a VH x-vh: 1 and their token, staff their token. */
async function file(req: Request, env: Env, id: string): Promise<Response> {
  if (req.method !== "GET") return json({ error: "Not found." }, 404);
  const ref = req.headers.get("x-ref");
  if (ref) return download(env, id, (tid) => refMayView(env, ref, tid));
  if (req.headers.get("x-vh") === "1") {
    const auth = await signedInVh(req, env);
    if ("refusal" in auth) return json({ error: auth.refusal }, 401);
    return download(env, id, (tid) => vhMayView(env, auth.vh, tid));
  }
  const email = await signedInEmail(req, env);
  if (!email) return json({ error: "Sign in again." }, 401);
  return download(env, id, (tid) => staffMayView(env, email, tid));
}

/** Demo site only: puts the made-up data back as it was (also on first visit, when the database is empty). */
async function reseedDemo(env: Env) {
  await env.DB.batch(demoSeed(Date.now()).map((sql) => env.DB.prepare(sql)));
  return true;
}

/** Demo site only: who the demo bar offers to view as. */
async function demoPersonas(env: Env): Promise<Response> {
  if (!(await env.DB.prepare("SELECT 1 FROM vhs LIMIT 1").first())) await reseedDemo(env);
  const staff = (
    await env.DB.prepare("SELECT name, email, role, super_admin, admin_of FROM people WHERE active = 1 AND id <> 'p_dsa' ORDER BY super_admin DESC, role, name").all<{
      name: string; email: string; role: string; super_admin: number; admin_of: string;
    }>()
  ).results.map((p) => {
    const admin = JSON.parse(p.admin_of || "[]") as string[];
    const role = p.role.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).replace("Crm", "CRM").replace("Bfa", "BFA");
    return { name: p.name, email: p.email, label: p.super_admin ? "Super admin" : admin.length ? `${role}, admin` : role };
  });
  const vhs = (await env.DB.prepare("SELECT name, dsa_code AS code, slug FROM vhs WHERE active = 1 ORDER BY name").all<{ name: string; code: string; slug: string }>()).results;
  return json({ data: { staff, vhs } });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    // NB Live (nb360…/live) and its staff list.
    const live = await nbLive(req, env, url);
    if (live) return live;
    if (env.DEMO === "1" && url.pathname === "/demo/personas") return demoPersonas(env);
    if (env.DEMO === "1" && url.pathname === "/demo/reset" && req.method === "POST") return json({ data: await reseedDemo(env) });
    if (url.pathname === "/directory/sync") return directorySync(req, env);
    if (url.pathname === "/directory/tickets") return ticketsExport(req, env);
    if (url.pathname === "/directory/registers") return registersExport(req, env);
    if (url.pathname === "/directory/payouts") return payoutsSync(req, env);
    if (url.pathname === "/createve/webhook") return createveWebhook(req, env);
    if (url.pathname === "/directory/vh-sync") return vhDirectorySync(req, env, refuse);
    if (url.pathname.startsWith("/dsa-api/")) return dsaApi(req, env, url.pathname.slice(9));
    if (url.pathname.startsWith("/vh-api/")) return vhApi(req, env, url.pathname.slice(8));
    if (url.pathname === "/upload") return upload(req, env);
    if (url.pathname.startsWith("/files/")) return file(req, env, url.pathname.slice(7));
    // The payout catalog (Bank rules → Payout catalog). Its page is static under /catalog/; its data comes from here.
    if (isCatalogApi(url.pathname)) return catalogApi(req, env, await signedInEmail(req, env));
    if (url.pathname === "/catalog") return Response.redirect(`${url.origin}/catalog/${url.search}`, 301);
    if (!url.pathname.startsWith("/api/")) {
      const res = page(url.pathname);
      return res;
    }

    const name = url.pathname.slice(5) as keyof typeof handlers;
    if (req.method !== "POST" || !Object.hasOwn(handlers, name)) return json({ error: "Not found." }, 404);
    const email = await signedInEmail(req, env);
    if (!email) return json({ error: "Sign in again." }, 401);
    let args: unknown = {};
    try {
      args = (await req.json()) ?? {};
    } catch {
      return json({ error: "Bad request." }, 400);
    }
    try {
      // A super admin viewing as someone (x-view-as: their person id) gets that person's reads, and nothing else.
      let ctx: { env: Env; email: string; viewAs?: { id: string; name: string } } = { env, email };
      const viewAs = req.headers.get("x-view-as");
      if (viewAs) {
        const { real, target } = await viewAsTarget(env, email, viewAs);
        if (!VIEW_AS_READS.has(name)) {
          return json({ error: `You're viewing as ${target.name}, which is read-only. Stop viewing as them to make changes.` }, 403);
        }
        ctx = { env, email: target.email, viewAs: { id: real.id, name: real.name } };
      }
      const fn = handlers[name] as (ctx: { env: Env; email: string }, a: unknown) => Promise<unknown>;
      return json({ data: await fn(ctx, args) });
    } catch (e) {
      if (e instanceof UserError) return json({ error: e.message }, 400);
      console.error(name, e);
      return json({ error: "Something went wrong. Try again." }, 500);
    }
  },

  async scheduled(c: ScheduledController, env: Env, ctx: ExecutionContext) {
    // Every 15 minutes: copy the bank catalog. The rest runs on the hourly tick only.
    ctx.waitUntil(syncCatalog(env).catch((e) => (console.error("catalog sync", e), null)));
    if (c.cron !== "17 * * * *") return;
    ctx.waitUntil(
      (async () => {
        const told = await noticeOverdue(env);
        if (told) console.log(`Told teams about ${told} newly overdue ticket(s).`);
        const late = await noticeLateAck(env);
        if (late) console.log(`Told admins about ${late} ticket(s) not acknowledged in time.`);
        const n = await escalateOverdue(env);
        if (n) console.log(`Escalated ${n} overdue ticket(s).`);
        const un = await noticeUnassigned(env);
        if (un) console.log(`Told admins about ${un} ticket(s) still unassigned.`);
        const wk = await weeklySummary(env);
        if (wk) console.log(`Sent the weekly summary for ${wk} team(s).`);
        const br = await brandingHourly(env).catch((e) => (console.error("branding hourly", e), { sent: 0, checked: 0 }));
        if (br.sent || br.checked) console.log(`Branding: retried ${br.sent} request(s), checked ${br.checked} with CreateVE.`);
        const dropped = await dropUnattached(env);
        if (dropped) console.log(`Dropped ${dropped} file(s) never attached.`);
      })(),
    );
  },
} satisfies ExportedHandler<Env>;
