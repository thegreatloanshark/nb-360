/**
 * The demo (vite --mode demo, published as a Claude artifact, hosted nowhere): NB 360's own Worker runs inside the
 * page. Its API calls (/api, /vh-api, /dsa-api, /demo) never leave the browser: they go to the Worker's fetch handler, with
 * an in-memory SQLite database (sql.js) standing in for D1, built from the real migrations and filled with
 * made-up data (worker/demoSeed.ts). Changes made during a demo are kept in this browser until "Reset demo data".
 */
import initSqlJs from "sql.js/dist/sql-asm.js";
import type { Database } from "sql.js";
import worker from "nb360-worker";

const migrations = import.meta.glob("../../migrations/*.sql", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
// The saved copy belongs to one set of migrations: after an update that adds one, the demo starts fresh.
const SAVED = `nb360.demo.db.${Object.keys(migrations).sort().pop()?.replace(/^.*\//, "") ?? ""}`;

type Value = string | number | null | Uint8Array;
const clean = (v: unknown): Value => (v === undefined || v === null ? null : typeof v === "boolean" ? (v ? 1 : 0) : (v as Value));

/** The part of D1's API that NB 360 uses, over sql.js. */
class Stmt {
  constructor(private db: Database, readonly sql: string, private params: Value[] = []) {}
  bind(...params: unknown[]) {
    return new Stmt(this.db, this.sql, params.map(clean));
  }
  exec() {
    const st = this.db.prepare(this.sql);
    try {
      st.bind(this.params);
      const results: Record<string, unknown>[] = [];
      while (st.step()) results.push(st.getAsObject());
      return { results, success: true, meta: { changes: this.db.getRowsModified() } };
    } finally {
      st.free();
    }
  }
  async all() {
    return this.exec();
  }
  async run() {
    return this.exec();
  }
  async first(col?: string) {
    const row = this.exec().results[0];
    return row === undefined ? null : col ? (row[col] ?? null) : row;
  }
}

function d1(db: Database) {
  return {
    prepare: (sql: string) => new Stmt(db, sql),
    async batch(stmts: Stmt[]) {
      db.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.exec());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

function save(db: Database) {
  try {
    const bytes = db.export();
    let s = "";
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    localStorage.setItem(SAVED, btoa(s));
  } catch {
    // No storage in this browser: the demo still works, and starts fresh on each visit.
  }
}

function load(SQL: Awaited<ReturnType<typeof initSqlJs>>): Database {
  try {
    const saved = localStorage.getItem(SAVED);
    for (const k of Object.keys(localStorage)) if (k.startsWith("nb360.demo.db") && k !== SAVED) localStorage.removeItem(k);
    if (saved) return new SQL.Database(Uint8Array.from(atob(saved), (c) => c.charCodeAt(0)));
  } catch {
    // Unreadable: start fresh.
  }
  const db = new SQL.Database();
  for (const name of Object.keys(migrations).sort()) db.exec(migrations[name]);
  return db;
}

export async function startDemoBackend() {
  const SQL = await initSqlJs();
  const db = load(SQL);
  db.exec("PRAGMA foreign_keys = ON");
  const env = {
    DB: d1(db),
    DEMO: "1",
    DEV_EMAIL: "kavya.menon@demo.nb360",
    APP_URL: "https://nb360.nbloans.workers.dev",
    DSA_LIMIT: { limit: async () => ({ success: true }) },
  };
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (url.host !== location.host || !/^\/(api|vh-api|dsa-api|demo|upload|files)(\/|$)/.test(url.pathname)) return real(input, init);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await (worker as any).fetch(req, env, ctx);
    if (req.method !== "GET" || url.pathname === "/demo/personas") save(db);
    return res;
  };
}
