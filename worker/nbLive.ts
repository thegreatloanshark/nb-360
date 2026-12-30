// NB Live inside NB360.
//
// 1. nb360…/live/* is NB Live (the live-call tool), a separate Worker
//    ("nb-live") reached through the NB_LIVE service binding. It is built with
//    the base path /live, so its pages, links and sign-in all stay on this
//    address. Until the binding is switched on in wrangler.jsonc, /live says
//    NB Live isn't connected.
// 2. /nb-live/staff tells NB Live who may host or co-host calls: NB360's
//    active Super Admins and team Admins. Only NB Live can read it (it sends
//    NB_LIVE_SECRET, a Worker secret shared with NB Live as NB360_SHARED_SECRET).
import type { Env } from "./api";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

const isLive = (path: string) => path === "/live" || path.startsWith("/live/");

/** Same-length, constant-time comparison of the shared secret. */
async function sameSecret(given: string, expected: string) {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([given, expected].map((s) => crypto.subtle.digest("SHA-256", enc.encode(s))));
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function staff(req: Request, env: Env) {
  const secret = env.NB_LIVE_SECRET?.trim();
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!secret || secret.length < 32 || !given || !(await sameSecret(given, secret))) return json({ error: "Not allowed." }, 401);
  const rows = (
    await env.DB.prepare("SELECT name, email, super_admin, admin_of FROM people WHERE active = 1 AND id <> 'p_dsa'").all<{
      name: string; email: string; super_admin: number; admin_of: string;
    }>()
  ).results;
  const hosts = rows.filter((p) => {
    if (p.super_admin) return true;
    try {
      return (JSON.parse(p.admin_of || "[]") as unknown[]).length > 0;
    } catch {
      return false;
    }
  });
  return json({ staff: hosts.map((p) => ({ name: p.name, email: p.email.trim().toLowerCase(), nb360: p.super_admin ? "super_admin" : "admin" })) });
}

/** Handles NB Live's paths, or returns null for everything else. */
export async function nbLive(req: Request, env: Env, url: URL): Promise<Response | null> {
  if (url.pathname === "/nb-live/staff" && req.method === "GET") return staff(req, env);
  if (!isLive(url.pathname)) return null;
  if (!env.NB_LIVE) return new Response("NB Live isn't connected to NB360 yet.", { status: 503, headers: { "content-type": "text/plain" } });
  // The request goes to NB Live unchanged (same address, cookies and body).
  return env.NB_LIVE.fetch(req);
}
