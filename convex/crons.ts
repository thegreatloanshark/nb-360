import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
// Retry queued emails (e.g. ones held while Gmail was not configured, or after a Gmail error).
crons.interval("flush email outbox", { minutes: 10 }, internal.emails.flushQueued, {});
// Tickets still open 3 days past their deadline notify Shivankur Ghosh and Adityaman Patra.
crons.interval("escalate overdue tickets", { hours: 1 }, internal.tickets.escalateOverdue, {});
export default crons;
