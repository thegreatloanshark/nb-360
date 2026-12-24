/**
 * VH360 sign-in. VHs sign in with the Clerk app they already use for NB Referrals; its session token is checked
 * here, and the person is matched to the VH list (synced from the Referrals "Vertical Heads" tab) by a verified
 * email, read once from Clerk with VH_CLERK_SECRET_KEY and then remembered as clerk_user_id.
 */
import { createRemoteJWKSet, jwtVerify } from "jose";
import { type Env, one, run } from "./api";

export type Vh = { dsa_code: string; name: string; email: string; mobile: string; role: string; active: number; slug: string; clerk_user_id: string | null };
export type VhAuth = { vh: Vh } | { refusal: string };

let jwks: { issuer: string; set: ReturnType<typeof createRemoteJWKSet> } | null = null;

export async function signedInVh(req: Request, env: Env): Promise<VhAuth> {
  if (env.DEV_EMAIL) {
    // Local development only: act as the VH whose DSA code is in x-dev-vh.
    const vh = await one<Vh>(env, "SELECT * FROM vhs WHERE dsa_code = ? AND active = 1", req.headers.get("x-dev-vh") ?? "");
    return vh ? { vh } : { refusal: "Not on the VH list." };
  }
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const issuer = env.VH_CLERK_ISSUER;
  if (!token || !issuer) return { refusal: "Sign in again." };
  let sub: string;
  try {
    if (jwks?.issuer !== issuer) jwks = { issuer, set: createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`)) };
    const { payload } = await jwtVerify(token, jwks.set, { issuer, clockTolerance: 5 });
    if (payload.azp && payload.azp !== new URL(req.url).origin) return { refusal: "Sign in again." };
    sub = String(payload.sub ?? "");
    if (!sub) return { refusal: "Sign in again." };
  } catch (e) {
    console.warn("VH token rejected:", (e as Error).message);
    return { refusal: "Sign in again." };
  }

  const known = await one<Vh>(env, "SELECT * FROM vhs WHERE clerk_user_id = ? AND active = 1", sub);
  if (known) return { vh: known };

  // First sign-in: match a verified email on the Clerk account to exactly one VH.
  if (!env.VH_CLERK_SECRET_KEY) return { refusal: "VH360 isn't set up yet: VH_CLERK_SECRET_KEY is missing." };
  const r = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(sub)}`, {
    headers: { authorization: `Bearer ${env.VH_CLERK_SECRET_KEY}` },
  });
  if (!r.ok) {
    console.error("Clerk user lookup failed", r.status);
    return { refusal: "Couldn't check your account just now. Try again in a minute." };
  }
  const user = (await r.json()) as { banned?: boolean; locked?: boolean; email_addresses?: { email_address: string; verification?: { status?: string } }[] };
  if (user.banned || user.locked) return { refusal: "Your account is disabled. Contact your admin." };
  const verified = (user.email_addresses ?? []).filter((e) => e.verification?.status === "verified").map((e) => e.email_address.toLowerCase());
  if (!verified.length) return { refusal: "Verify your email address first, then sign in again." };
  const matches = (
    await env.DB.prepare(`SELECT * FROM vhs WHERE active = 1 AND clerk_user_id IS NULL AND email IN (${verified.map(() => "?").join(",")})`)
      .bind(...verified)
      .all<Vh>()
  ).results;
  if (matches.length !== 1) {
    return { refusal: matches.length ? "Your account matches more than one VH. Contact your admin." : "Your email isn't on the VH list. Contact your admin." };
  }
  await run(env, "UPDATE vhs SET clerk_user_id = ? WHERE dsa_code = ? AND clerk_user_id IS NULL", sub, matches[0].dsa_code);
  return { vh: { ...matches[0], clerk_user_id: sub } };
}
