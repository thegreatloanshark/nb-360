/**
 * Who sees what in NB 360: the one map that the screens (which tabs show) and the Worker (which data it gives out)
 * both read. A person's teams are their team from the NB360 sheet's Team table plus every vertical they're an
 * admin of (Leadership table), so an admin who runs two teams sees both teams' tabs. Super admins see everything.
 *
 * Every NB 360 user gets Tickets, Branding (raise and follow creative requests) and Banks (payout catalog and bank
 * rules). The rest, by team:
 */
export type AccessPerson = { role: string; adminOf: string[]; superAdmin: boolean };
export type Area = "incidents" | "registers" | "tracker";

const OPS = ["crm", "payouts", "banking_alliance", "collections", "bfa", "program_management", "city_ops", "leadership"];

const AREA_TEAMS: Record<Area, string[]> = {
  // Shared outages: every team but Branding.
  incidents: OPS,
  // Hold and Missing-MIS registers: Payouts, Banking Alliance and BFA keep them; CRM, Collections, Leadership,
  // Program Management and City Ops read them. Not Branding.
  registers: OPS,
  // Collections tracker: Collections and Banking Alliance keep it; Payouts, BFA, Leadership, Program Management and
  // City Ops read it. Not CRM or Branding.
  tracker: ["collections", "banking_alliance", "payouts", "bfa", "program_management", "city_ops", "leadership"],
};

const teamsOf = (p: AccessPerson) => [p.role, ...p.adminOf];

export const sees = (p: AccessPerson, area: Area) => p.superAdmin || teamsOf(p).some((t) => AREA_TEAMS[area].includes(t));

/** NB 360's "Your apps" menu (it replaces the NB Hub launcher). An app without an address yet stays out of the menu. */
export type AppLink = { id: string; name: string; tagline: string; url: string };
const APPS: (Omit<AppLink, "url"> & { url: string | null; teams: string[] | "all" })[] = [
  { id: "referrals", name: "NB Referrals", tagline: "Refer a Loan Partner and follow referrals", url: "https://nb-referrals.nbloans.workers.dev", teams: "all" },
  { id: "createve", name: "CreateVE", tagline: "Branding's board: requests, approvals, library, socials", url: "https://createve.nbloans.workers.dev", teams: ["branding"] },
  // On Vercel only, which is down: they show to Leadership once they're on Cloudflare and have an address here.
  { id: "partner-live-deck", name: "Partner Live deck", tagline: "NoBroker Loans partner presentation", url: null, teams: ["leadership"] },
  { id: "india-map", name: "India map", tagline: "Where NoBroker Loans works", url: null, teams: ["leadership"] },
];

export function appsFor(p: AccessPerson): AppLink[] {
  const mine = teamsOf(p);
  return APPS.filter((a) => a.url && (a.teams === "all" || p.superAdmin || a.teams.some((t) => mine.includes(t)))).map(({ id, name, tagline, url }) => ({
    id,
    name,
    tagline,
    url: url!,
  }));
}

/** The Branding team (and super admins) get a CreateVE link in NB 360's nav: they work requests there. */
export const worksInCreateVe = (p: AccessPerson) => p.superAdmin || teamsOf(p).includes("branding");
