/**
 * NB 360 on Cloudflare: this Worker serves the app (the built page, embedded at build time) and its API
 * (POST /api/<function>), and runs the hourly ticket escalation. People sign in with Clerk (the
 * "NB360" app, invite-only); every API call carries Clerk's short-lived session token, checked here.
 */
import { createRemoteJWKSet, jwtVerify } from "jose";
import { type Env, UserError, dsaHandlers, escalateOverdue, noticeOverdue, handlers as ticketHandlers, peopleHandlers, profileHandlers } from "./api";

const handlers = { ...ticketHandlers, ...peopleHandlers, ...profileHandlers };
import { ASSETS } from "./assets.gen";
import { directorySync, ticketsExport } from "./directory";

/** The built page. Hashed files under /assets/ never change; anything else unknown is the app itself. */
function page(path: string) {
  const isDsa = path === "/dsa" || path.startsWith("/dsa/");
  const file = ASSETS[path] ?? ASSETS[isDsa ? "/dsa.html" : "/index.html"];
  const immutable = path.startsWith("/assets/") && !!ASSETS[path];
  return new Response(file.body, {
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
  if (req.method !== "POST" || !Object.hasOwn(dsaHandlers, name)) return json({ error: "Not found." }, 404);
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
    const fn = dsaHandlers[name as keyof typeof dsaHandlers] as (env: Env, a: unknown) => Promise<unknown>;
    return json({ data: await fn(env, args) });
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, 400);
    console.error("dsa", name, e);
    return json({ error: "Something went wrong. Try again." }, 500);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/directory/sync") return directorySync(req, env);
    if (url.pathname === "/directory/tickets") return ticketsExport(req, env);
    if (url.pathname.startsWith("/dsa-api/")) return dsaApi(req, env, url.pathname.slice(9));
    if (!url.pathname.startsWith("/api/")) return page(url.pathname);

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
      const fn = handlers[name] as (ctx: { env: Env; email: string }, a: unknown) => Promise<unknown>;
      return json({ data: await fn({ env, email }, args) });
    } catch (e) {
      if (e instanceof UserError) return json({ error: e.message }, 400);
      console.error(name, e);
      return json({ error: "Something went wrong. Try again." }, 500);
    }
  },

  async scheduled(_c: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      (async () => {
        const told = await noticeOverdue(env);
        if (told) console.log(`Told admins about ${told} newly overdue ticket(s).`);
        const n = await escalateOverdue(env);
        if (n) console.log(`Escalated ${n} overdue ticket(s).`);
      })(),
    );
  },
} satisfies ExportedHandler<Env>;
