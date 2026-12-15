import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { ticketTeam } from "./schema";
import { canSeeAll, requirePerson } from "./lib/access";
import {
  ESCALATE_AFTER_MS,
  ESCALATION_EMAILS,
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
    lastActivityAt: t.lastActivityAt,
    openChildren: children.filter((c) => c.status === "open").length,
    rating: t.rating ?? null,
    caseType: t.caseType ?? null,
  };
}

// ---------- Reads ----------

export const list = query({
  args: {
    view: v.union(v.literal("inbox"), v.literal("raised"), v.literal("all")),
    status: v.optional(v.union(v.literal("open"), v.literal("closed"))),
  },
  handler: async (ctx, { view, status }) => {
    const { me, teams } = await requireTicketUser(ctx);
    const st = status ?? "open";
    let rows: Doc<"tickets">[] = [];
    if (view === "all") {
      if (!canSeeAll(me)) throw new ConvexError("Only the internal team sees every ticket.");
      rows = await ctx.db
        .query("tickets")
        .order("desc")
        .filter((q) => q.eq(q.field("status"), st))
        .take(300);
    } else {
      for (const team of teams) {
        const part =
          view === "inbox"
            ? await ctx.db.query("tickets").withIndex("by_to_status", (q) => q.eq("toTeam", team).eq("status", st)).collect()
            : await ctx.db.query("tickets").withIndex("by_from_status", (q) => q.eq("fromTeam", team).eq("status", st)).collect();
        rows.push(...part);
      }
    }
    const out = await Promise.all(rows.map((t) => summary(ctx, t)));
    // Open: what waits on me first, then by deadline. Closed: newest first.
    return st === "open"
      ? out.sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.deadline - b.deadline)
      : out.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  },
});

export const counts = query({
  args: {},
  handler: async (ctx) => {
    const { teams } = await requireTicketUser(ctx);
    let inbox = 0;
    let waitingOnMe = 0;
    for (const team of teams) {
      const handling = await ctx.db.query("tickets").withIndex("by_to_status", (q) => q.eq("toTeam", team).eq("status", "open")).collect();
      inbox += handling.length;
      waitingOnMe += handling.filter((t) => t.waitingOn === "handler").length;
      const raised = await ctx.db.query("tickets").withIndex("by_from_status", (q) => q.eq("fromTeam", team).eq("status", "open")).collect();
      waitingOnMe += raised.filter((t) => t.waitingOn === "raiser").length;
    }
    return { inbox, waitingOnMe };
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
      },
      messages: messages.map((m) => ({ ...m, authorName: authors.get(m.authorId)! })),
      linked,
      me: {
        side,
        canReply: t.status === "open" && side !== null,
        canClose: t.status === "open" && t.raisedBy === me._id,
        canPassOn: t.status === "open" && side === "handler" && t.toTeam === "payouts" && t.fromTeam === "crm",
      },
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
    await ctx.db.patch(id, { waitingOn: side === "handler" ? "raiser" : "handler", lastActivityAt: Date.now() });

    const to = side === "handler" ? await raiserSide(ctx, t) : await teamMembers(ctx, t.toTeam);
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
    await notify(ctx, await teamMembers(ctx, t.toTeam), {
      kind: "ticket.closed",
      title: `${ticketNo(t.number)} closed by ${me.name}: TAT ${tat}/5, quality ${quality}/5`,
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

    const emails = (process.env.TICKET_ESCALATION_EMAILS?.split(",") ?? ESCALATION_EMAILS).map((e) => e.trim().toLowerCase()).filter(Boolean);
    const to: Id<"people">[] = [];
    for (const email of emails) {
      const p = await ctx.db.query("people").withIndex("by_email", (q) => q.eq("email", email)).unique();
      if (p?.active) to.push(p._id);
      else console.warn(`Ticket escalation: ${email} is not an active person in people; not notified.`);
    }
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
