/**
 * Read-only access to the catalog's Supabase project (the BA team sheet syncs into it with Apps Script).
 * Browsers never talk to Supabase: only this Worker does, with a backend key kept as Worker secrets:
 *   CATALOG_SUPABASE_URL         https://<project>.supabase.co (a var in wrangler.jsonc)
 *   SUPABASE_SECRET_KEY          a backend key (sb_secret_…) for that project, a Worker secret
 *                                (CATALOG_SUPABASE_SECRET_KEY is also accepted and wins if both are set)
 * Nothing here writes to Supabase.
 */
export type CatalogEnv = { CATALOG_SUPABASE_URL?: string; CATALOG_SUPABASE_SECRET_KEY?: string; SUPABASE_SECRET_KEY?: string; DEV_EMAIL?: string };
export type Supa = { url: string; key: string };

export function supabaseSettings(env: CatalogEnv): Supa | null {
  const url = String(env.CATALOG_SUPABASE_URL || "").trim().replace(/\/$/, "");
  const key = String(env.CATALOG_SUPABASE_SECRET_KEY || env.SUPABASE_SECRET_KEY || "").trim();
  // Local development (DEV_EMAIL set) may point at a stand-in on this machine; deployed, only a Supabase project.
  const local = !!env.DEV_EMAIL && /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url);
  if ((!local && !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url)) || !key) return null;
  return { url, key };
}

export async function supabaseGet<T = unknown>(s: Supa, path: string): Promise<T> {
  const resp = await fetch(`${s.url}/rest/v1/${path}`, {
    headers: { apikey: s.key, Authorization: `Bearer ${s.key}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!resp.ok) throw new Error(`Supabase responded ${resp.status}`);
  return (await resp.json()) as T;
}
