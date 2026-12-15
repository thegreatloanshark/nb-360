/**
 * nb-core: the shared Convex schema for the NB Hub apps (backend schema v2, 2 Dec 2026).
 *
 * Wall Kit, NB 360 and NB CreateE share one Convex project. Convex deploys schema and
 * functions from a single codebase, so this file is the one copy of the whole schema.
 * It lives in NB 360 for now because NB 360 is the first app with a backend; move the
 * convex/ folder to its own nb-core repo when a second app starts writing to it.
 *
 * Additions to v2 (marked "v2+"):
 *   people.superAdmin    who approves referral paid-out stages (open question: who)
 *   approvals.gate       adds "super_admin" for payouts
 *   emailSends.error     why a send is still queued or failed
 *   emailSends.attempts, leaseUntil  retry count and send lock
 *   referralMilestones.emailSendId
 *   people.role          adds "payouts"
 *   notifications        eventId optional, adds kind (tickets notify without a feed event)
 *   tickets, ticketMessages, counters   query tickets (NB 360 Tickets screen), with assignee and manual escalation
 */
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const role = v.union(
  v.literal("vh"),
  v.literal("leadership"),
  v.literal("operations"),
  v.literal("banking_alliance"),
  v.literal("crm"),
  v.literal("collections"),
  v.literal("bfa"),
  v.literal("branding"),
  v.literal("staff"),
  v.literal("payouts"), // v2+: the Payouts team, in the middle of query tickets
);

/** Teams that raise and answer query tickets. Collections is a sub-function of Banking Alliance. */
export const ticketTeam = v.union(
  v.literal("crm"),
  v.literal("payouts"),
  v.literal("banking_alliance"),
  v.literal("collections"),
);

export const team = v.union(
  v.literal("banking_alliance"),
  v.literal("crm"),
  v.literal("collections"),
  v.literal("bfa"),
);

export const sourceApp = v.union(
  v.literal("wallkit"),
  v.literal("nb360"),
  v.literal("createEngine"),
  v.literal("catalog"),
  v.literal("referrals"),
  v.literal("live"),
  v.literal("socials"),
);

export const milestoneStage = v.union(
  v.literal("leads_100"),
  v.literal("onboarded"),
  v.literal("business"),
  v.literal("paid_out"),
);

export const creativeStage = v.union(
  v.literal("raised"),
  v.literal("routed"),
  v.literal("todo"),
  v.literal("in_progress"),
  v.literal("done"),
  v.literal("shared"),
  v.literal("delivered"),
  v.literal("declined"),
);

export const creativeType = v.union(
  v.literal("poster"),
  v.literal("infographic"),
  v.literal("deck_pdf"),
  v.literal("deck_ppt"),
  v.literal("video"),
  v.literal("event"),
  v.literal("other"),
);

export const creativeStyle = v.union(
  v.literal("minimalistic"),
  v.literal("infographic"),
  v.literal("info_heavy"),
);

export default defineSchema({
  // ---------- Shared ----------
  people: defineTable({
    name: v.string(),
    email: v.string(), // Workspace address, stored lower-case
    role,
    vertical: v.optional(v.string()),
    isApprover: v.boolean(), // leadership sign-off (Suraj, Adityaman)
    superAdmin: v.optional(v.boolean()), // v2+: approves referral payouts
    referralsVhKey: v.optional(v.string()),
    asanaUserId: v.optional(v.string()),
    trelloUserId: v.optional(v.string()),
    apps: v.array(v.string()), // app ids this person can open, e.g. "nb360"
    clerkUserId: v.optional(v.string()),
    active: v.boolean(),
  })
    .index("by_email", ["email"])
    .index("by_role", ["role"])
    .index("by_referralsVhKey", ["referralsVhKey"]),

  approvals: defineTable({
    subjectType: v.union(
      v.literal("wallUpdate"),
      v.literal("catalogUpdate"),
      v.literal("emailTemplate"),
      v.literal("brandRules"),
      v.literal("referralPayout"),
    ),
    subjectId: v.string(),
    gate: v.union(v.literal("brand"), v.literal("leadership"), v.literal("super_admin")),
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("rejected"),
      v.literal("changes"),
    ),
    requestedBy: v.optional(v.id("people")), // empty when a system (e.g. Referrals) asked
    decidedBy: v.optional(v.id("people")),
    decidedAt: v.optional(v.number()),
    note: v.optional(v.string()),
  })
    .index("by_subject", ["subjectType", "subjectId"])
    .index("by_gate_status", ["gate", "status"]),

  events: defineTable({
    sourceApp,
    type: v.string(), // e.g. "referral.milestone"
    priority: v.union(v.literal("P0"), v.literal("normal")),
    team: v.optional(team),
    subjectType: v.string(),
    subjectId: v.string(),
    summary: v.string(),
    payload: v.any(),
  })
    .index("by_source_time", ["sourceApp"])
    .index("by_priority_time", ["priority"]),

  // Top notifications (Wall Kit style), newest first. Also what the hub's bell will show (P4).
  notifications: defineTable({
    personId: v.id("people"),
    eventId: v.optional(v.id("events")), // v2+: optional
    kind: v.optional(v.string()), // v2+: e.g. "ticket.new", "ticket.reply", "ticket.escalated"
    title: v.string(),
    link: v.string(),
    readAt: v.optional(v.number()),
  }).index("by_person_unread", ["personId", "readAt"]),

  counters: defineTable({ name: v.string(), value: v.number() }).index("by_name", ["name"]),

  // ---------- NB 360: query tickets ----------
  // Each ticket has exactly two sides: the team that raised it and the team that handles it.
  // Payouts passing a CRM query on = a new linked ticket (parentId) raised by Payouts.
  tickets: defineTable({
    number: v.number(), // shown as T-0001
    raisedBy: v.id("people"),
    fromTeam: ticketTeam,
    toTeam: ticketTeam,
    category: v.string(), // a key from convex/lib/tickets.ts, or "other"
    otherText: v.optional(v.string()), // what "other" is about
    caseType: v.optional(v.union(v.literal("mis"), v.literal("spot"))),
    subject: v.string(),
    description: v.string(),
    details: v.array(v.object({ label: v.string(), value: v.string() })), // LAN ID, retail ID, … plus extras
    deadline: v.number(), // set by the raiser (end of that day, India time)
    status: v.union(v.literal("open"), v.literal("closed")),
    waitingOn: v.union(v.literal("handler"), v.literal("raiser")),
    parentId: v.optional(v.id("tickets")),
    lastActivityAt: v.number(),
    closedAt: v.optional(v.number()),
    rating: v.optional(v.object({ tat: v.number(), quality: v.number(), comment: v.optional(v.string()) })),
    escalatedAt: v.optional(v.number()),
    escalatedBy: v.optional(v.id("people")), // set when someone escalates by hand; absent for the 3-day job
    escalationReason: v.optional(v.string()),
    assigneeId: v.optional(v.id("people")), // who on the handling team owns it
  })
    .index("by_to_status", ["toTeam", "status"])
    .index("by_assignee_status", ["assigneeId", "status"])
    .index("by_from_status", ["fromTeam", "status"])
    .index("by_status_deadline", ["status", "deadline"])
    .index("by_parent", ["parentId"])
    .index("by_number", ["number"]),

  ticketMessages: defineTable({
    ticketId: v.id("tickets"),
    authorId: v.id("people"),
    side: v.union(v.literal("raiser"), v.literal("handler")),
    body: v.string(),
    kind: v.union(
      v.literal("message"),
      v.literal("closed"),
      v.literal("passed_on"),
      v.literal("assigned"),
      v.literal("escalated"),
    ),
  }).index("by_ticket", ["ticketId"]),

  // ---------- Wall Kit (P0) ----------
  wallUpdates: defineTable({
    kind: v.union(v.literal("ranking"), v.literal("milestone"), v.literal("achievement")),
    team,
    title: v.string(),
    body: v.string(),
    personId: v.optional(v.id("people")),
    metric: v.optional(v.string()),
    value: v.optional(v.number()),
    rank: v.optional(v.number()),
    period: v.string(),
    origin: v.union(v.literal("manual"), v.literal("sheet"), v.literal("leadership")),
    sheetRowKey: v.optional(v.string()),
    status: v.union(
      v.literal("draft"),
      v.literal("pending_approval"),
      v.literal("live"),
      v.literal("archived"),
    ),
    approvalId: v.optional(v.id("approvals")),
    createdBy: v.id("people"),
  })
    .index("by_team_status", ["team", "status"])
    .index("by_sheetRowKey", ["sheetRowKey"]),

  wallTasks: defineTable({
    kind: v.union(v.literal("task"), v.literal("detail"), v.literal("escalation")),
    team,
    title: v.string(),
    notes: v.string(),
    ownerId: v.id("people"),
    status: v.union(
      v.literal("open"),
      v.literal("in_progress"),
      v.literal("done"),
      v.literal("escalated"),
    ),
    dueAt: v.optional(v.number()),
    linkedUpdateId: v.optional(v.id("wallUpdates")),
    onScreen: v.boolean(),
  })
    .index("by_owner_status", ["ownerId", "status"])
    .index("by_team_status", ["team", "status"]),

  sheetSyncs: defineTable({
    sheetId: v.string(),
    startedAt: v.number(),
    rowsRead: v.number(),
    rowsChanged: v.number(),
    status: v.union(v.literal("ok"), v.literal("failed")),
    error: v.optional(v.string()),
  }),

  // ---------- NB 360 (P1) ----------
  referralMilestones: defineTable({
    vhId: v.id("people"),
    partnerRef: v.string(),
    partnerName: v.string(),
    stage: milestoneStage,
    payoutStage: v.optional(v.string()),
    amount: v.optional(v.number()),
    reachedAt: v.number(),
    approvalId: v.optional(v.id("approvals")),
    emailedAt: v.optional(v.number()),
    emailSendId: v.optional(v.id("emailSends")), // v2+
  })
    .index("by_vh_stage", ["vhId", "stage"])
    .index("by_partnerRef", ["partnerRef"]),

  catalogUpdates: defineTable({
    catalogRef: v.string(),
    change: v.union(v.literal("added"), v.literal("edited"), v.literal("removed")),
    before: v.optional(v.any()),
    after: v.optional(v.any()),
    summary: v.string(),
    status: v.union(
      v.literal("pending_brand"),
      v.literal("approved"),
      v.literal("rejected"),
      v.literal("sent"),
    ),
    approvalId: v.optional(v.id("approvals")),
  }).index("by_status", ["status"]),

  emailTemplates: defineTable({
    key: v.string(),
    name: v.string(),
    subject: v.string(),
    bodyHtml: v.string(),
    audience: v.union(v.literal("vh"), v.literal("internal"), v.literal("leadership")),
    status: v.union(v.literal("draft"), v.literal("approved"), v.literal("retired")),
    approvalId: v.optional(v.id("approvals")),
  }).index("by_key", ["key"]),

  emailSends: defineTable({
    templateId: v.id("emailTemplates"),
    to: v.array(v.string()),
    fields: v.any(),
    eventId: v.optional(v.id("events")),
    status: v.union(v.literal("queued"), v.literal("sent"), v.literal("failed")),
    gmailMessageId: v.optional(v.string()),
    sentAt: v.optional(v.number()),
    error: v.optional(v.string()), // v2+
    attempts: v.optional(v.number()), // v2+
    leaseUntil: v.optional(v.number()), // v2+: stops two senders sending the same email
  })
    .index("by_status", ["status"])
    .index("by_event", ["eventId"])
    .index("by_template_status", ["templateId", "status"]),

  socialItems: defineTable({
    platform: v.union(
      v.literal("linkedin"),
      v.literal("youtube"),
      v.literal("instagram"),
      v.literal("x"),
      v.literal("reddit"),
    ),
    direction: v.union(v.literal("in"), v.literal("out")),
    externalId: v.string(),
    payload: v.any(),
  }),

  // ---------- NB CreateE (P2) ----------
  creativeRequests: defineTable({
    source: v.union(
      v.literal("nb360_form"),
      v.literal("change_request"),
      v.literal("wallkit_banking"),
      v.literal("catalog_new_bank"),
      v.literal("catalog_upcoming_bank"),
      v.literal("live"),
      v.literal("referrals"),
    ),
    requestedBy: v.optional(v.id("people")),
    type: creativeType,
    style: v.optional(creativeStyle),
    brief: v.string(),
    purpose: v.string(),
    files: v.array(v.union(v.id("_storage"), v.string())),
    audience: v.union(v.literal("one_vh"), v.literal("all_vhs"), v.literal("internal")),
    stage: creativeStage,
    assigneeId: v.optional(v.id("people")),
    deadline: v.optional(v.number()),
    deadlineSetBy: v.optional(v.id("people")),
    trelloCardId: v.optional(v.string()),
    asanaTaskId: v.optional(v.string()),
    parentRequestId: v.optional(v.id("creativeRequests")),
    fromEventId: v.optional(v.id("events")),
    shareDecision: v.optional(v.union(v.literal("wide"), v.literal("requester_only"))),
    declineReason: v.optional(v.string()),
  })
    .index("by_stage", ["stage"])
    .index("by_assignee_stage", ["assigneeId", "stage"])
    .index("by_source", ["source"])
    .index("by_parent", ["parentRequestId"])
    .index("by_requester", ["requestedBy"]),

  stageChanges: defineTable({
    requestId: v.id("creativeRequests"),
    from: creativeStage,
    to: creativeStage,
    byId: v.optional(v.id("people")),
    at: v.number(),
  }).index("by_request", ["requestId"]),

  routingRules: defineTable({
    type: creativeType,
    assigneeId: v.id("people"),
    backupId: v.optional(v.id("people")),
    email: v.string(),
  }).index("by_type", ["type"]),

  generationJobs: defineTable({
    requestId: v.id("creativeRequests"),
    style: creativeStyle,
    prompt: v.string(),
    brandRulesId: v.id("brandRules"),
    engine: v.literal("gpt"),
    tokensUsed: v.optional(v.number()),
    status: v.union(v.literal("running"), v.literal("ok"), v.literal("failed")),
  }).index("by_request", ["requestId"]),

  assets: defineTable({
    requestId: v.id("creativeRequests"),
    version: v.number(),
    driveFileId: v.string(),
    driveLink: v.string(),
    attached: v.boolean(),
    tags: v.array(v.string()),
  })
    .index("by_request_version", ["requestId", "version"])
    .index("by_tag", ["tags"]),

  brandRules: defineTable({
    version: v.number(),
    charterFile: v.id("_storage"),
    colors: v.any(),
    styles: v.array(creativeStyle),
    tone: v.any(),
    rules: v.any(),
    status: v.union(v.literal("draft"), v.literal("approved")),
    approvalId: v.optional(v.id("approvals")),
  }),
});
