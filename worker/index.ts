/**
 * NB 360 on Cloudflare: this Worker serves the app (the built page, embedded at build time) and its API
 * (POST /api/<function>), and runs the hourly ticket escalation. Cloudflare Access sits in front of
 * the whole site: people sign in with a one-time code sent to their email, and Access passes the
 * signed-in email to the Worker in a signed token, which is checked here.
 */
import { createRemoteJWKSet, jwtVerify } from "jose";
import { type Env, UserError, escalateOverdue, handlers } from "./api";
import { ASSETS } from "./assets.gen";

/** The built page. Hashed files under /assets/ never change; anything else unknown is the app itself. */
function page(path: string) {
  const file = ASSETS[path] ?? ASSETS["/index.html"];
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

/** The signed-in email, from Cloudflare Access's token. Null when there is none or it doesn't check out. */
async function signedInEmail(req: Request, env: Env): Promise<string | null> {
  if (env.DEV_EMAIL) return req.headers.get("x-dev-email") || env.DEV_EMAIL; // local development only
  const token = req.headers.get("cf-access-jwt-assertion");
  if (!token || !env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  try {
    jwks ??= createRemoteJWKSet(new URL(`${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`));
    const { payload } = await jwtVerify(token, jwks, { issuer: env.ACCESS_TEAM_DOMAIN, audience: env.ACCESS_AUD });
    return typeof payload.email === "string" ? payload.email.toLowerCase() : null;
  } catch (e) {
    console.warn("Access token rejected:", (e as Error).message);
    return null;
  }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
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
    ctx.waitUntil(escalateOverdue(env).then((n) => n && console.log(`Escalated ${n} overdue ticket(s).`)));
  },
} satisfies ExportedHandler<Env>;
