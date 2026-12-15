import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { ticketTeam } from "./schema";
import { canSeeAll, requirePerson } from "./lib/access";
import {
  ESCALATE_AFTER_MS,
  ESCALATION_EMAILS,
  PARTNER_CRM_LABEL,
  ROUTES,
  TEAM_LABEL,
  type TicketTeam,
  categoriesFor,
  categoryLabel,
  teamsOfRole,
  ticketNo,
} from "./lib/ticketRules";
import { notify, teamMembers } from "./lib/notify";

const link = (id: Id<"tickets">) => `#tickets:${id}`;

/** Tickets live in NB 360: CRM, Payouts, Banking Alliance, Collections, plus the oversight roles (read only). */
async function requireTicketUser(ctx: QueryCtx) {
  const me = await requirePerson(ctx, "nb360");
  const teams = teamsOfRole(me.role);
  if (!teams.length && !canSeeAll(me)) throw new ConvexError("Tickets are for CRM, Payouts, Banking Alliance and Collections.");
  return { me, teams };
}

function sideOf(t: Doc<"tickets">, me: Doc<"people">, teams: TicketTeam[]): "raiser" | "handler" | null {
  if (teams.includes(t.toTeam)) return "handler";
  if (teams.includes(t.fromTeam)) return "raiser";
  return null;
}

function canView(t: Doc<"tickets">, me: Doc<"people">, teams: TicketTeam[]) {
  return sideOf(t, me, teams) !== null || canSeeAll(me);
}

async function summary(ctx: QueryCtx, t: Doc<"tickets">) {
  const raiser = await ctx.db.get(t.raisedBy);
  const assignee = t.assigneeId ? await ctx.db.get(t.assigneeId) : null;
  const children = await ctx.db.query("tickets").withIndex("by_parent", (q) => q.eq("parentId", t._id)).collect();
  const now = Date.now();
  return {
    _id: t._id,
    no: ticketNo(t.number),
    subject: t.subject,
    category: t.category === "other" ? `Other: ${t.otherText ?? ""}` : categoryLabel(t.fromTeam, t.toTeam, t.category),
    fromTeam: t.fromTeam,
    toTeam: t.toTeam,
    raiserName: raiser?.name ?? "?",
    status: t.status,
    waitingOn: t.waitingOn,
    deadline: t.deadline,
    overdue: t.status === "open" && now > t.deadline,
    escalated: !!t.escalatedAt,
    escalatedByHand: !!t.escalatedBy,
    assigneeId: t.assigneeId ?? null,
    assigneeName: assignee?.name ?? null,
    createdAt: t._creationTime,
    lastActivityAt: t.lastActivityAt,
    partnerCrmId: t.details.find((d) => d.label === PARTNER_CRM_LABEL)?.value ?? null,
    openChildren: children.filter((c) => c.status === "open").length,
    rating: t.rating ?? null,
    caseType: t.caseType ?? null,
  };
}

// ---------- Reads ----------

/** Every ticket this person's teams are on (either side), or every ticket for the oversight roles. */
async function scope(
  ctx: QueryCtx,
  me: Doc<"people">,
  teams: TicketTeam[],
  view: "inbox" | "raised" | "mine" | "all",
  status: "open" | "closed" | null,
) {
  const statuses = status ? [status] : (["open", "closed"] as const);
  const rows = new Map<string, Doc<"tickets">>();
  for (const st of statuses) {
    if (view === "all") {
      if (!canSeeAll(me)) throw new ConvexError("Only the internal team sees every ticket.");
      for (const t of await ctx.db.query("tickets").withIndex("by_status_deadline", (q) => q.eq("status", st)).collect()) rows.set(t._id, t);
    } else if (view === "mine") {
      for (const t of await ctx.db
        .query("tickets")
        .withIndex("by_assignee_status", (q) => q.eq("assigneeId", me._id).eq("status", st))
        .collect())
        rows.set(t._id, t);
    } else {
      for (const team of teams) {
        const part =
          view === "inbox"
            ? await ctx.db.query("tickets").withIndex("by_to_status", (q) => q.eq("toTeam", team).eq("status", st)).collect()
            : await ctx.db.query("tickets").withIndex("by_from_status", (q) => q.eq("fromTeam", team).eq("status", st)).collect();
        for (const t of part) rows.set(t._id, t);
      }
    }
  }
  return [...rows.values()];
}

/** Matches NBLT000012, 12, the subject, or any detail value (LAN ID, retail ID, partner CRM ticket ID…). */
function matches(t: Doc<"tickets">, q: string) {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const num = needle.replace(/^nblt-?0*/, "");
  if (/^\d+$/.test(num) && Number(num) === t.number) return true;
  if (t.subject.toLowerCase().includes(needle)) return true;
  return t.details.some((d) => d.value.toLowerCase().includes(needle));
}

const sortBy = v.union(v.literal("deadline"), v.literal("updated"), v.literal("created"));

export const list = query({
  args: {
    view: v.union(v.literal("inbox"), v.literal("raised"), v.literal("mine"), v.literal("all")),
    status: v.optional(v.union(v.literal("open"), v.literal("closed"))),
    search: v.optional(v.string()),
    sort: v.optional(sortBy),
    page: v.optional(v.number()),
    pageSize: v.optional(v.number()),
  },
  handler: async (ctx, a) => {
    const { me, teams } = await requireTicketUser(ctx);
    const search = a.search?.trim() ?? "";
    // A search looks through open and closed tickets alike: people search by ID to find old ones.
    const all = (await scope(ctx, me, teams, a.view, search ? null : (a.status ?? "open"))).filter((t) => matches(t, search));

    const now = Date.now();
    const sort = a.sort ?? "deadline";
    all.sort((x, y) => {
      if (sort === "updated") return y.lastActivityAt - x.lastActivityAt;
      if (sort === "created") return y._creationTime - x._creationTime;
      // Deadline: open before closed, overdue first, then soonest.
      const open = Number(y.status === "open") - Number(x.status === "open");
      const late = Number(y.status === "open" && now > y.deadline) - Number(x.status === "open" && now > x.deadline);
      return open || late || x.deadline - y.deadline;
    });

    const pageSize = Math.min(Math.max(Math.floor(a.pageSize ?? 10), 5), 100);
    const pages = Math.max(1, Math.ceil(all.length / pageSize));
    const page = Math.min(Math.max(Math.floor(a.page ?? 1), 1), pages);
    const slice = all.slice((page - 1) * pageSize, page * pageSize);
    return { rows: await Promise.all(slice.map((t) => summary(ctx, t))), total: all.length, page, pages, pageSize };
  },
});

/** The tiles above the list. */
export const counts = query({
  args: {},
  handler: async (ctx) => {
    const { me, teams } = await requireTicketUser(ctx);
    const now = Date.now();
    const open = teams.length
      ? [...(await scope(ctx, me, teams, "inbox", "open")), ...(await scope(ctx, me, teams, "raised", "open"))]
      : await scope(ctx, me, teams, "all", "open");
    const unique = [...new Map(open.map((t) => [t._id, t])).values()];
    const waitingOnMe = unique.filter(
      (t) => (teams.includes(t.toTeam) && t.waitingOn === "handler") || (teams.includes(t.fromTeam) && t.waitingOn === "raiser"),
    ).length;
    return {
      open: unique.length,
      overdue: unique.filter((t) => now > t.deadline).length,
      waitingOnMe,
      mine: (await scope(ctx, me, teams, "mine", "open")).length,
      inbox: unique.filter((t) => teams.includes(t.toTeam)).length,
    };
  },
});

export const get = query({
  args: { id: v.id("tickets") },
  handler: async (ctx, { id }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await ctx.db.get(id);
    if (!t || !canView(t, me, teams)) return null;
    const messages = await ctx.db.query("ticketMessages").withIndex("by_ticket", (q) => q.eq("ticketId", id)).collect();
    const authors = new Map<string, string>();
    for (const m of messages) if (!authors.has(m.authorId)) authors.set(m.authorId, (await ctx.db.get(m.authorId))?.name ?? "?");
    const raiser = await ctx.db.get(t.raisedBy);

    // Linked tickets, only those this person may see (CRM never sees Payouts' tickets to Banking Alliance).
    const parent = t.parentId ? await ctx.db.get(t.parentId) : null;
    const children = await ctx.db.query("tickets").withIndex("by_parent", (q) => q.eq("parentId", id)).collect();
    const linked = [];
    for (const l of [...(parent ? [parent] : []), ...children]) {
      if (canView(l, me, teams)) linked.push({ ...(await summary(ctx, l)), relation: l._id === parent?._id ? "parent" : "child" });
    }

    const side = sideOf(t, me, teams);
    const assignable =
      side === "handler" && t.status === "open"
        ? await Promise.all((await teamMembers(ctx, t.toTeam)).map(async (pid) => ({ _id: pid, name: (await ctx.db.get(pid))?.name ?? "?" })))
        : [];
    return {
      ticket: {
        ...(await summary(ctx, t)),
        description: t.description,
        details: t.details,
        otherText: t.otherText ?? null,
        raisedBy: t.raisedBy,
        raiserEmail: raiser?.email ?? "",
        createdAt: t._creationTime,
        closedAt: t.closedAt ?? null,
        escalationReason: t.escalationReason ?? null,
      },
      messages: messages.map((m) => ({ ...m, authorName: authors.get(m.authorId)! })),
      linked,
      me: {
        side,
        canReply: t.status === "open" && side !== null,
        canClose: t.status === "open" && t.raisedBy === me._id,
        canPassOn: t.status === "open" && side === "handler" && t.toTeam === "payouts" && t.fromTeam === "crm",
        canAssign: assignable.length > 0,
        canEscalate: t.status === "open" && side !== null && !t.escalatedAt,
        id: me._id,
      },
      assignable,
    };
  },
});

/** What the "Raise a ticket" form offers this person. */
export const options = query({
  args: {},
  handler: async (ctx) => {
    const { teams } = await requireTicketUser(ctx);
    return teams.map((from) => ({
      from,
      label: TEAM_LABEL[from],
      to: ROUTES[from].map((to) => ({ to, label: TEAM_LABEL[to], categories: categoriesFor(from, to) })),
    }));
  },
});

// ---------- Writes ----------

async function nextNumber(ctx: MutationCtx) {
  const c = await ctx.db.query("counters").withIndex("by_name", (q) => q.eq("name", "tickets")).unique();
  if (c) {
    await ctx.db.patch(c._id, { value: c.value + 1 });
    return c.value + 1;
  }
  await ctx.db.insert("counters", { name: "tickets", value: 1 });
  return 1;
}

export const create = mutation({
  args: {
    fromTeam: ticketTeam,
    toTeam: ticketTeam,
    category: v.string(),
    otherText: v.optional(v.string()),
    caseType: v.optional(v.union(v.literal("mis"), v.literal("spot"))),
    subject: v.string(),
    description: v.string(),
    details: v.array(v.object({ label: v.string(), value: v.string() })),
    deadline: v.number(),
    parentId: v.optional(v.id("tickets")),
  },
  handler: async (ctx, a) => {
    const { me, teams } = await requireTicketUser(ctx);
    if (!teams.includes(a.fromTeam)) throw new ConvexError(`You can't raise tickets for ${TEAM_LABEL[a.fromTeam]}.`);
    if (!ROUTES[a.fromTeam].includes(a.toTeam)) {
      throw new ConvexError(`${TEAM_LABEL[a.fromTeam]} raises tickets to ${ROUTES[a.fromTeam].map((t) => TEAM_LABEL[t]).join(" or ")} only.`);
    }
    if (!categoriesFor(a.fromTeam, a.toTeam).some((c) => c.key === a.category)) throw new ConvexError("Choose a query type.");
    const otherText = a.otherText?.trim();
    if (a.category === "other" && !otherText) throw new ConvexError("Describe the issue for \"Other\".");
    const subject = a.subject.trim();
    if (!subject) throw new ConvexError("Add a subject.");
    const details = a.details
      .map((d) => ({ label: d.label.trim(), value: d.value.trim() }))
      .filter((d) => d.label && d.value);
    if (a.deadline < Date.now() - 60_000) throw new ConvexError("The deadline can't be in the past.");

    let parent: Doc<"tickets"> | null = null;
    if (a.parentId) {
      parent = await ctx.db.get(a.parentId);
      if (!parent || parent.status !== "open" || parent.toTeam !== "payouts" || a.fromTeam !== "payouts" || !teams.includes("payouts")) {
        throw new ConvexError("Only Payouts can pass on an open ticket it is handling.");
      }
    }

    const now = Date.now();
    const number = await nextNumber(ctx);
    const id = await ctx.db.insert("tickets", {
      number,
      raisedBy: me._id,
      fromTeam: a.fromTeam,
      toTeam: a.toTeam,
      category: a.category,
      otherText: a.category === "other" ? otherText : undefined,
      caseType: a.caseType,
      subject,
      description: a.description.trim(),
      details,
      deadline: a.deadline,
      status: "open",
      waitingOn: "handler",
      parentId: a.parentId,
      lastActivityAt: now,
    });

    if (parent) {
      await ctx.db.insert("ticketMessages", {
        ticketId: parent._id,
        authorId: me._id,
        side: "handler",
        kind: "passed_on",
        body: `Passed on to ${TEAM_LABEL[a.toTeam]}.`,
      });
      await ctx.db.patch(parent._id, { lastActivityAt: now });
    }

    await notify(ctx, await teamMembers(ctx, a.toTeam), {
      kind: "ticket.new",
      title: `${ticketNo(number)} from ${TEAM_LABEL[a.fromTeam]}: ${subject}`,
      link: link(id),
    });
    return id;
  },
});

export const reply = mutation({
  args: { id: v.id("tickets"), body: v.string() },
  handler: async (ctx, { id, body }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await ctx.db.get(id);
    if (!t) throw new ConvexError("Ticket not found.");
    const side = sideOf(t, me, teams);
    if (!side) throw new ConvexError("Only the two teams on this ticket can reply.");
    if (t.status !== "open") throw new ConvexError("This ticket is closed. Raise a new one.");
    const text = body.trim();
    if (!text) throw new ConvexError("Write a reply.");
    await ctx.db.insert("ticketMessages", { ticketId: id, authorId: me._id, side, kind: "message", body: text });
    await ctx.db.patch(id, {
      waitingOn: side === "handler" ? "raiser" : "handler",
      lastActivityAt: Date.now(),
      // Nobody picked it up yet: the first person on the handling team to reply owns it.
      ...(side === "handler" && !t.assigneeId ? { assigneeId: me._id } : {}),
    });

    const to = side === "handler" ? await raiserSide(ctx, t) : t.assigneeId ? [t.assigneeId] : await teamMembers(ctx, t.toTeam);
    await notify(ctx, to.filter((p) => p !== me._id), {
      kind: "ticket.reply",
      title: `${ticketNo(t.number)}: ${side === "handler" ? TEAM_LABEL[t.toTeam] : TEAM_LABEL[t.fromTeam]} replied`,
      link: link(id),
    });
  },
});

/** The raiser, plus their teammates: anyone on the raising team may follow up; only the raiser closes. */
async function raiserSide(ctx: MutationCtx, t: Doc<"tickets">) {
  const team = await teamMembers(ctx, t.fromTeam);
  return team.includes(t.raisedBy) ? team : [t.raisedBy, ...team];
}

const score = v.number();
export const close = mutation({
  args: { id: v.id("tickets"), tat: score, quality: score, comment: v.optional(v.string()) },
  handler: async (ctx, { id, tat, quality, comment }) => {
    const { me } = await requireTicketUser(ctx);
    const t = await ctx.db.get(id);
    if (!t) throw new ConvexError("Ticket not found.");
    if (t.raisedBy !== me._id) throw new ConvexError("Only the person who raised this ticket can close it.");
    if (t.status !== "open") throw new ConvexError("This ticket is already closed.");
    for (const s of [tat, quality]) {
      if (!Number.isInteger(s) || s < 0 || s > 5) throw new ConvexError("Ratings are whole numbers from 0 to 5.");
    }
    const now = Date.now();
    const note = comment?.trim() || undefined;
    await ctx.db.patch(id, { status: "closed", closedAt: now, lastActivityAt: now, rating: { tat, quality, comment: note } });
    await ctx.db.insert("ticketMessages", {
      ticketId: id,
      authorId: me._id,
      side: "raiser",
      kind: "closed",
      body: `Closed. TAT ${tat}/5, quality of resolution ${quality}/5.${note ? ` "${note}"` : ""}`,
    });
    await notify(ctx, t.assigneeId ? [t.assigneeId] : await teamMembers(ctx, t.toTeam), {
      kind: "ticket.closed",
      title: `${ticketNo(t.number)} closed by ${me.name}: TAT ${tat}/5, quality ${quality}/5`,
      link: link(id),
    });
  },
});

/** Anyone on the handling team picks a ticket up, or gives it to a teammate. `personId` absent = unassign. */
export const assign = mutation({
  args: { id: v.id("tickets"), personId: v.optional(v.id("people")) },
  handler: async (ctx, { id, personId }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await ctx.db.get(id);
    if (!t) throw new ConvexError("Ticket not found.");
    if (sideOf(t, me, teams) !== "handler") throw new ConvexError(`Only ${TEAM_LABEL[t.toTeam]} assigns this ticket.`);
    if (t.status !== "open") throw new ConvexError("This ticket is closed.");
    if (personId && !(await teamMembers(ctx, t.toTeam)).includes(personId)) {
      throw new ConvexError(`Assign it to someone in ${TEAM_LABEL[t.toTeam]}.`);
    }
    if (personId === t.assigneeId) return;
    const who = personId ? await ctx.db.get(personId) : null;
    await ctx.db.patch(id, { assigneeId: personId, lastActivityAt: Date.now() });
    await ctx.db.insert("ticketMessages", {
      ticketId: id,
      authorId: me._id,
      side: "handler",
      kind: "assigned",
      body: !who ? "Unassigned." : who._id === me._id ? "Picked this up." : `Assigned to ${who.name}.`,
    });
    if (who && who._id !== me._id) {
      await notify(ctx, [who._id], {
        kind: "ticket.assigned",
        title: `${ticketNo(t.number)} assigned to you by ${me.name}: ${t.subject}`,
        link: link(id),
      });
    }
  },
});

async function escalationPeople(ctx: MutationCtx) {
  const emails = (process.env.TICKET_ESCALATION_EMAILS?.split(",") ?? ESCALATION_EMAILS).map((e) => e.trim().toLowerCase()).filter(Boolean);
  const to: Id<"people">[] = [];
  for (const email of emails) {
    const p = await ctx.db.query("people").withIndex("by_email", (q) => q.eq("email", email)).unique();
    if (p?.active) to.push(p._id);
    else console.warn(`Ticket escalation: ${email} is not an active person in people; not notified.`);
  }
  return to;
}

/** Either team on the ticket escalates it by hand, with a reason, before the 3-day job would. Once per ticket. */
export const escalate = mutation({
  args: { id: v.id("tickets"), reason: v.string() },
  handler: async (ctx, { id, reason }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const t = await ctx.db.get(id);
    if (!t) throw new ConvexError("Ticket not found.");
    const side = sideOf(t, me, teams);
    if (!side) throw new ConvexError("Only the two teams on this ticket can escalate it.");
    if (t.status !== "open") throw new ConvexError("This ticket is closed.");
    if (t.escalatedAt) throw new ConvexError("This ticket has already been escalated.");
    const why = reason.trim();
    if (!why) throw new ConvexError("Say why you are escalating.");
    const now = Date.now();
    await ctx.db.patch(id, { escalatedAt: now, escalatedBy: me._id, escalationReason: why, lastActivityAt: now });
    await ctx.db.insert("ticketMessages", { ticketId: id, authorId: me._id, side, kind: "escalated", body: `Escalated: ${why}` });
    const others = [
      ...(t.assigneeId ? [t.assigneeId] : await teamMembers(ctx, t.toTeam)),
      ...(side === "handler" ? await teamMembers(ctx, t.fromTeam) : []),
    ];
    await notify(ctx, [...(await escalationPeople(ctx)), ...others].filter((p) => p !== me._id), {
      kind: "ticket.escalated",
      title: `${ticketNo(t.number)} escalated by ${me.name} (${TEAM_LABEL[t.fromTeam]} → ${TEAM_LABEL[t.toTeam]}): ${why}`,
      link: link(id),
    });
  },
});

// ---------- Escalation (cron) ----------

/** Open tickets 3 days past their deadline notify Shivankur Ghosh and Adityaman Patra, once each. */
export const escalateOverdue = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - ESCALATE_AFTER_MS;
    const late = await ctx.db
      .query("tickets")
      .withIndex("by_status_deadline", (q) => q.eq("status", "open").lt("deadline", cutoff))
      .collect();
    const pending = late.filter((t) => !t.escalatedAt);
    if (!pending.length) return { escalated: 0 };

    const to = await escalationPeople(ctx);
    for (const t of pending) {
      const days = Math.floor((Date.now() - t.deadline) / 86_400_000);
      await notify(ctx, to, {
        kind: "ticket.escalated",
        title: `${ticketNo(t.number)} is ${days} days past its deadline (${TEAM_LABEL[t.fromTeam]} → ${TEAM_LABEL[t.toTeam]}): ${t.subject}`,
        link: link(t._id),
      });
      await ctx.db.patch(t._id, { escalatedAt: Date.now() });
    }
    return { escalated: pending.length };
  },
});
