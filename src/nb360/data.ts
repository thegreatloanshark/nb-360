/**
 * NB 360's data layer: calls the Worker's API (POST /api/<function>) and keeps screens fresh by
 * re-reading every 15 seconds, when the tab comes back into view, and right after any change.
 * Same shape as Convex's hooks: useQuery(api.x.y, args | "skip") and useMutation(api.x.y).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Handlers } from "../../worker/api";
import { demoHeaders } from "../shared/demo";

type Name = keyof Handlers;
type ArgsOf<N extends Name> = Parameters<Handlers[N]>[1];
export type ResultOf<N extends Name> = Awaited<ReturnType<Handlers[N]>>;
export type Fn<N extends Name> = { name: N };
/** Ids are plain strings on Cloudflare. */
export type Id<_T extends string> = string;

export const api = {
  people: {
    me: { name: "people.me" } as Fn<"people.me">,
    list: { name: "people.list" } as Fn<"people.list">,
    reinvite: { name: "people.reinvite" } as Fn<"people.reinvite">,
  },
  profile: {
    get: { name: "profile.get" } as Fn<"profile.get">,
    update: { name: "profile.update" } as Fn<"profile.update">,
  },
  settings: {
    get: { name: "settings.get" } as Fn<"settings.get">,
    save: { name: "settings.save" } as Fn<"settings.save">,
  },
  audit: {
    list: { name: "audit.list" } as Fn<"audit.list">,
  },
  routing: {
    get: { name: "routing.get" } as Fn<"routing.get">,
    save: { name: "routing.save" } as Fn<"routing.save">,
    setAway: { name: "people.setAway" } as Fn<"people.setAway">,
  },
  templates: {
    list: { name: "templates.list" } as Fn<"templates.list">,
    save: { name: "templates.save" } as Fn<"templates.save">,
    remove: { name: "templates.delete" } as Fn<"templates.delete">,
  },
  tickets: {
    list: { name: "tickets.list" } as Fn<"tickets.list">,
    counts: { name: "tickets.counts" } as Fn<"tickets.counts">,
    get: { name: "tickets.get" } as Fn<"tickets.get">,
    options: { name: "tickets.options" } as Fn<"tickets.options">,
    create: { name: "tickets.create" } as Fn<"tickets.create">,
    reply: { name: "tickets.reply" } as Fn<"tickets.reply">,
    close: { name: "tickets.close" } as Fn<"tickets.close">,
    assign: { name: "tickets.assign" } as Fn<"tickets.assign">,
    escalate: { name: "tickets.escalate" } as Fn<"tickets.escalate">,
    askDsa: { name: "tickets.askDsa" } as Fn<"tickets.askDsa">,
    vhs: { name: "tickets.vhs" } as Fn<"tickets.vhs">,
    similar: { name: "tickets.similar" } as Fn<"tickets.similar">,
    targets: { name: "tickets.targets" } as Fn<"tickets.targets">,
    resolve: { name: "tickets.resolve" } as Fn<"tickets.resolve">,
    reject: { name: "tickets.reject" } as Fn<"tickets.reject">,
    reopen: { name: "tickets.reopen" } as Fn<"tickets.reopen">,
    setPriority: { name: "tickets.setPriority" } as Fn<"tickets.setPriority">,
    setDeadline: { name: "tickets.setDeadline" } as Fn<"tickets.setDeadline">,
    external: { name: "tickets.external" } as Fn<"tickets.external">,
    note: { name: "tickets.note" } as Fn<"tickets.note">,
    remove: { name: "tickets.delete" } as Fn<"tickets.delete">,
    merge: { name: "tickets.merge" } as Fn<"tickets.merge">,
  },
  reports: {
    get: { name: "reports.get" } as Fn<"reports.get">,
  },
  registers: {
    options: { name: "registers.options" } as Fn<"registers.options">,
    forTicket: { name: "registers.forTicket" } as Fn<"registers.forTicket">,
  },
  incidents: {
    list: { name: "incidents.list" } as Fn<"incidents.list">,
    get: { name: "incidents.get" } as Fn<"incidents.get">,
    create: { name: "incidents.create" } as Fn<"incidents.create">,
    update: { name: "incidents.update" } as Fn<"incidents.update">,
    link: { name: "incidents.link" } as Fn<"incidents.link">,
  },
  holds: {
    list: { name: "holds.list" } as Fn<"holds.list">,
    get: { name: "holds.get" } as Fn<"holds.get">,
    save: { name: "holds.save" } as Fn<"holds.save">,
    action: { name: "holds.action" } as Fn<"holds.action">,
  },
  mis: {
    list: { name: "mis.list" } as Fn<"mis.list">,
    get: { name: "mis.get" } as Fn<"mis.get">,
    save: { name: "mis.save" } as Fn<"mis.save">,
    action: { name: "mis.action" } as Fn<"mis.action">,
  },
  catalog: {
    list: { name: "catalog.list" } as Fn<"catalog.list">,
    rules: { name: "catalog.rules" } as Fn<"catalog.rules">,
    refresh: { name: "catalog.refresh" } as Fn<"catalog.refresh">,
  },
  banks: {
    list: { name: "banks.list" } as Fn<"banks.list">,
    get: { name: "banks.get" } as Fn<"banks.get">,
    save: { name: "banks.save" } as Fn<"banks.save">,
    setActive: { name: "banks.setActive" } as Fn<"banks.setActive">,
  },
  tracker: {
    list: { name: "tracker.list" } as Fn<"tracker.list">,
    get: { name: "tracker.get" } as Fn<"tracker.get">,
    save: { name: "tracker.save" } as Fn<"tracker.save">,
  },
  branding: {
    options: { name: "branding.options" } as Fn<"branding.options">,
    list: { name: "branding.list" } as Fn<"branding.list">,
    get: { name: "branding.get" } as Fn<"branding.get">,
    create: { name: "branding.create" } as Fn<"branding.create">,
    accept: { name: "branding.accept" } as Fn<"branding.accept">,
    changes: { name: "branding.changes" } as Fn<"branding.changes">,
    revise: { name: "branding.revise" } as Fn<"branding.revise">,
    decideExtra: { name: "branding.decideExtra" } as Fn<"branding.decideExtra">,
    retry: { name: "branding.retry" } as Fn<"branding.retry">,
    flags: { name: "branding.flags" } as Fn<"branding.flags">,
    handleFlag: { name: "branding.handleFlag" } as Fn<"branding.handleFlag">,
  },
  finance: {
    overview: { name: "finance.overview" } as Fn<"finance.overview">,
    list: { name: "finance.list" } as Fn<"finance.list">,
    get: { name: "finance.get" } as Fn<"finance.get">,
    save: { name: "finance.save" } as Fn<"finance.save">,
    discard: { name: "finance.discard" } as Fn<"finance.discard">,
    draftMonth: { name: "finance.draftMonth" } as Fn<"finance.draftMonth">,
    send: { name: "finance.send" } as Fn<"finance.send">,
    payouts: { name: "finance.payouts" } as Fn<"finance.payouts">,
  },
  admin: {
    viewAs: { name: "admin.viewAs" } as Fn<"admin.viewAs">,
  },
  notifications: {
    mine: { name: "notifications.mine" } as Fn<"notifications.mine">,
    markRead: { name: "notifications.markRead" } as Fn<"notifications.markRead">,
  },
};

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/**
 * Viewing as someone (super admins, read-only): kept for this browser tab only. Every call then carries
 * x-view-as, and the Worker answers as that person and refuses any change.
 */
const VIEW_AS_KEY = "nb360.viewAs";
export function viewingAs(): { id: string; name: string } | null {
  try {
    return JSON.parse(sessionStorage.getItem(VIEW_AS_KEY) ?? "null");
  } catch {
    return null;
  }
}
export function setViewingAs(v: { id: string; name: string } | null) {
  if (v) sessionStorage.setItem(VIEW_AS_KEY, JSON.stringify(v));
  else sessionStorage.removeItem(VIEW_AS_KEY);
  location.hash = "#tickets";
  location.reload();
}
const viewAsHeaders = (): Record<string, string> => {
  const v = viewingAs();
  return v ? { "x-view-as": v.id } : {};
};

/** Clerk's session token for each call; set once by the app when Clerk has loaded. */
let getToken: () => Promise<string | null> = async () => null;
export const setTokenGetter = (fn: () => Promise<string | null>) => {
  getToken = fn;
  // The payout catalog (Banks → Payout catalog) runs in a same-origin frame and asks for the token here.
  (window as unknown as { __nb360CatalogToken?: () => Promise<string | null> }).__nb360CatalogToken = fn;
};

/** Headers to open a ticket's file (GET /files/<id>) as the signed-in person. */
export async function fileHeaders(): Promise<Record<string, string>> {
  const token = await getToken();
  return { ...(token ? { authorization: `Bearer ${token}` } : {}), ...demoHeaders() };
}

export async function call<N extends Name>(name: N, args: ArgsOf<N>): Promise<ResultOf<N>> {
  const token = await getToken();
  const res = await fetch(`/api/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...demoHeaders(), ...(name === "admin.viewAs" ? {} : viewAsHeaders()) },
    body: JSON.stringify(args ?? {}),
    credentials: "same-origin",
  });
  const body = res.headers.get("content-type")?.includes("application/json") ? await res.json() : null;
  if (!body) throw new ApiError("Something went wrong. Reload the page.", res.status);
  if (!res.ok) throw new ApiError(body.error ?? "Something went wrong.", res.status);
  return body.data;
}

// Every mounted query re-reads when this ticks: on the timer, on focus, and after a change.
const listeners = new Set<() => void>();
export const refreshAll = () => listeners.forEach((l) => l());
const POLL_MS = 15_000;
let timer: ReturnType<typeof setInterval> | null = null;
function subscribe(l: () => void) {
  listeners.add(l);
  if (!timer) {
    timer = setInterval(() => document.visibilityState === "visible" && refreshAll(), POLL_MS);
    window.addEventListener("focus", refreshAll);
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && refreshAll());
  }
  return () => {
    listeners.delete(l);
  };
}

/** undefined while loading (like Convex). An error is thrown to the nearest error boundary. */
export function useQuery<N extends Name>(fn: Fn<N>, ...rest: ArgsOf<N> extends Record<string, never> ? [] | [ArgsOf<N> | "skip"] : [ArgsOf<N> | "skip"]): ResultOf<N> | undefined {
  const args = rest[0] ?? ({} as ArgsOf<N>);
  const key = args === "skip" ? null : JSON.stringify(args);
  const [state, setState] = useState<{ key: string | null; data: ResultOf<N> | undefined; error?: Error }>({ key: null, data: undefined });
  const seq = useRef(0);

  const load = useCallback(() => {
    if (key === null) return;
    const mine = ++seq.current;
    call(fn.name, JSON.parse(key)).then(
      (data) => mine === seq.current && setState({ key, data }),
      (error: Error) => mine === seq.current && setState((s) => ({ key, data: s.key === key ? s.data : undefined, error })),
    );
  }, [fn.name, key]);

  useEffect(() => {
    load();
    return subscribe(load);
  }, [load]);

  if (state.error && state.key === key && state.data === undefined) throw state.error;
  return state.key === key ? state.data : undefined;
}

/** A function that makes the change, then refreshes every screen. */
export function useMutation<N extends Name>(fn: Fn<N>) {
  return useCallback(
    async (args: ArgsOf<N>) => {
      const r = await call(fn.name, args);
      refreshAll();
      return r;
    },
    [fn.name],
  );
}
