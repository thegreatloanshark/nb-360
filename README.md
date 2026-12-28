# NB 360 and VH360

Two apps from one repo and one `convex/` codebase, each deployed to its own Convex project:

- **VH360** (`apps/vh360`, app id `vh360`): what Vertical Heads use: their referral milestones and payouts, their feed, and (later) creative requests. Branding and leadership also manage the email templates and outbox here.
- **NB 360** (`apps/nb360`): **standalone, on Cloudflare, and for now only the query ticketing system** (Tickets and its top notifications) for CRM, Payouts, Banking Alliance and Collections. One Worker (`worker/`) serves the page and its API, tickets live in a D1 database (`migrations/`), and People sign in with Clerk (the "NB360" app): invite-only, email and password with no codes, 30-day sessions. Notifications are in-app only. It does not use Convex or Vercel. See [NB 360 on Cloudflare](#nb-360-on-cloudflare).

VH360 is a tile on the [NB Hub](https://github.com/thegreatloanshark/nb-hub) with its own Vercel project. Screens live once in `src/screens`.

Stack: Vite + React, [Convex](https://convex.dev) (the shared `nb-core` project), Clerk sign-in, Gmail API on Google Workspace.

## What is built (Phases 1–2 of the brief)

| Screen | VH360 | NB 360 | What |
|---|---|---|---|
| Milestones | VH: their own partners. Internal team: pick a VH to see what they see | Every VH, with a VH filter | Each referred partner: 100 leads → onboarded → first business → paid out, with dates and email status |
| Feed | Without other VHs' referral events (internal team can view as a VH) | Everything | Events from all sources, newest first, filter by source |
| Payout approvals | — | Super admin | Paid-out stages wait here; approving emails the VH |
| Email templates | Branding edits, leadership approves | Same | Template editor with `{{fields}}` and live preview; any edit sends it back for approval |
| Outbox | Branding, leadership, internal team | Same | Every send with status, reason and Gmail message id; retry failed sends |
| Tickets | — | CRM, Payouts, Banking Alliance, Collections; leadership and Branding see all | Query tickets between the teams (below) |
| Top notifications | — | Everyone | Strip with the newest unread notice and a bell with the full list, newest first; clicking opens the ticket |

Rules the code enforces:

- A person opens an app only when its id (`vh360`, `nb360`) is in their `people.apps`. VHs are refused NB 360 even if it is listed. Ben and Huma are not added.
- Emails go out only from **approved** templates. Emails raised before approval wait in the outbox and are released the moment the template is approved.
- Paid-out stages are never emailed before the super admin approves them.
- Referrals can resend the same milestone safely; it is stored once.

### Tickets (NB 360)

Tickets are numbered NBLT and a 6-digit sequence (NBLT000001, NBLT000002, …).

The flow agreed on 15 Dec 2026. Payouts is in the middle of every route:

- CRM → Payouts (payout doubt, eligibility, max cap, bank conditions, collection-related, Other).
- Payouts → Banking Alliance (eligibility, max cap, bank conditions, processing doubt, Other) and Payouts → Collections (invoice raised and bank amount received for MIS cases, spot-case query, Other).
- Banking Alliance and Collections → Payouts (more details needed, Other).
- "Other" always needs a description of the issue.

Rules:

- Payouts can **pass on** a CRM ticket to Banking Alliance or Collections. It becomes a linked ticket that CRM can't see; Payouts relays the answer.
- Case details are a checklist (LAN ID, Retail ID, Bank, Partner or DSA, Amount, Partner CRM ticket ID) plus any extra details. The partner CRM ticket ID shows in the list and is searchable.
- Anyone on the handling team can pick a ticket up or give it to a teammate (the assignee is notified). If nobody has, the first person on that team to reply becomes the assignee. Replies and the closing rating then go to the assignee rather than the whole team.
- Views: To us, Assigned to me, Raised by us, and All (leadership and Branding). Search by ticket number (NBLT000012, or just 12), subject, LAN ID, partner CRM ticket ID or any detail; a search covers open and closed tickets. Sort by deadline (overdue first), last updated or newest; 10, 25, 50 or 100 per page. Tiles count open-to-us, overdue, waiting on my team, and assigned to me.
- Either team on a ticket can **escalate** it by hand once, with a reason; this notifies the escalation people straight away, and the 3-day job then skips it.
- The raiser sets a deadline (end of that day, India time). Only the raiser closes a ticket, and rates it 0–5 on TAT and quality of resolution.
- An hourly job notifies the people in `ticketRules.ESCALATION_EMAILS` (Shivankur Ghosh, Adityaman Patra) once when a ticket is still open 3 days after its deadline. Override with `npx convex env set TICKET_ESCALATION_EMAILS a@x,b@y`. They must be in `people` with NB 360 access to receive it.
- Every hop sends an in-app notice (no email). Finance email templates are not built yet.
- Team members are people with role `crm`, `payouts`, `banking_alliance` or `collections`. Banking Alliance also works Collections tickets when no one has the `collections` role.

Not built yet (later phases): Catalog review, Wall Kit events, creative request form and My requests (needs CreateE), NB Live, Socials.

## Inspect deterrent

Every page of both apps loads `src/shared/deterrent.ts`. In deployed builds it blocks right-click (except in text fields), F12, Ctrl/Cmd+Shift+I/J/C/K, Ctrl/Cmd+U and Ctrl/Cmd+S, covers the page while docked developer tools are open, and prints a warning in the console. No source maps are shipped.

It is a deterrent, not security: anyone determined can still see what the browser receives. Data is protected by the access checks in `convex/lib/access.ts`. It is off in `npm run dev`; set `VITE_ALLOW_INSPECT=true` in Vercel and redeploy to turn it off in a deployed build.

## Payout catalog (Banks → Payout catalog)

The partner payout catalog moved here from nbloans-catalog.vercel.app (28 Dec 2026). **Banks** now opens on it (`#banks`), with
**Bank rules** next to it (`#banks:rules`). It covers the NoBroker catalog, the 3rd party (FinWizz) catalog and CarDekho vehicle loans.

- **Page:** `static/catalog/`, served as Worker static assets at `/catalog/` and shown in a same-origin frame. It has no sign-in of its own:
  `nb360-bridge.js` adds the NB 360 session token to its data requests. Opened on its own, it sends the visitor to `/#banks`.
- **Data:** only through the Worker (`worker/catalog/`), and only for people who can open NB 360's ticket screens:
  - `GET /catalog/api/catalog` reads the catalog from the **Catalog** Supabase project, read-only. The BA team sheet stays the source of
    truth; Apps Script syncs it to Supabase. Browsers never contact Supabase.
  - `GET /catalog/finwizz-data.json`, `/catalog/vehicle-data.json` and `/catalog/vehicle-pdf-terms.json` come from `worker/catalog/data/`.
- **Super admins only** (the Worker enforces it; the page only hides the buttons):
  - downloading any catalog PDF;
  - the change log (`POST /catalog/api/catalog-changes`: summary, full log, the edit-locked log PDF and "Verify a PDF");
  - `POST /catalog/api/stamp`, the IP and time printed on each downloaded PDF.
- **Secrets:** set both on the `nb360` Worker; never commit them.

  ```bash
  npx wrangler secret put CATALOG_SUPABASE_URL
  ```

  ```bash
  npx wrangler secret put CATALOG_SUPABASE_SECRET_KEY
  ```

  Until they are set, the catalog shows "Catalog service is not configured". The URL is `https://<project>.supabase.co`. The key is a backend
  (`sb_secret_…`) key of that project.
- **Local development:** in `.dev.vars`, `CATALOG_SUPABASE_URL` may point at a stand-in on `http://127.0.0.1:<port>` (allowed only when
  `DEV_EMAIL` is set).

## The shared Convex schema

`convex/schema.ts` is the whole `nb-core` schema v2 (Wall Kit, NB 360 and CreateE tables). Convex deploys schema and functions from one codebase, so **only one repo can deploy to `nb-core`**. It lives here because NB 360 is the first app with a backend. When Wall Kit or CreateE start writing to it, move `convex/` into its own `nb-core` repo (or have those apps add their functions here); deploying a different `convex/` folder to the same project from another repo would delete NB 360's functions.

Small additions to v2, marked `v2+` in the schema: `people.superAdmin`, a `super_admin` approval gate, and `error`, `attempts`, `leaseUntil` on `emailSends`.

## NB 360 on Cloudflare

Live at https://nb360.nbloans.workers.dev (Worker `nb360`, D1 database `nb360`).

- **Sign-in**: Clerk app "NB360" (`evolved-snail-2041`), sign-up mode Restricted (invite-only), password sign-in only (no email codes, Device Trust off), sessions last 30 days. Accepting an invite verifies the email, so sign-up asks only for a password. Anyone without a password sets one under the account button (top right) or with "Forgot password?" on the sign-in screen. The page sends Clerk's session token with every API call; the Worker checks it (`CLERK_ISSUER` in `wrangler.jsonc`) and looks the email up in `people`; anyone not there, or removed, sees "No access".
- **Invites**: the super admin's People tab adds a person and sends one Clerk invitation, valid 15 days, never resent. It needs the Worker secret `CLERK_SECRET_KEY` (Clerk → NB360 → API keys → Secret key), set in Cloudflare → Workers → nb360 → Settings → Variables and Secrets.
- **Notifications**: in the app only (strip and bell); no emails.
- **Roles**: `crm`, `payouts`, `banking_alliance` (also covers Collections), `collections` act for their team. `branding`, `leadership`, `staff`, `operations` see every ticket. **Super admin** (`super_admin = 1`, "God mode") acts for every team: raises from any team, replies, assigns, passes on, escalates, and closes any ticket.
- **Live updates**: screens re-read every 15 seconds, when the tab is focused again, and right after any change.
- **Escalation**: a cron at minute 17 of every hour notifies the escalation people about open tickets 3 days past their deadline.

People are normally added from the People tab. From the terminal (no invite is sent):
```bash
npx wrangler d1 execute nb360 --remote --command "INSERT INTO people (id, name, email, role, active, super_admin, created_at) VALUES ('p_' || lower(hex(randomblob(8))), 'Name', 'name@nobroker.in', 'payouts', 1, 0, unixepoch() * 1000)"
```

Develop and deploy:
```bash
npm run db:migrate:local      # local D1
npm run dev:nb360             # builds the page, then wrangler dev on :8787 (.dev.vars: DEV_EMAIL="you@nobroker.in" skips sign-in on the API)
npm run db:migrate            # remote D1
npm run deploy:nb360
```
The built page is embedded into the Worker (`scripts/embed-assets.mjs`), so a deploy is a single script upload.

## Set up (VH360)

1. **Convex**: `npx convex dev` (log in, create the project `nb-core`). For production: `npx convex deploy`.
2. **Clerk**: create an application (Google sign-in, restricted to the NoBroker domain), add a JWT template named `convex`, and in Convex set:
   ```bash
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://<your-clerk-issuer>
   ```
3. **Referrals secret**: `npx convex env set REFERRALS_WEBHOOK_SECRET <long random string>`; give the same value to NB Referrals.
4. **Gmail** (until this is done, emails wait in the outbox as "Gmail sending is not configured yet"):
   - In Google Cloud, create a service account and a JSON key.
   - In Google Workspace Admin → Security → API controls → Domain-wide delegation, add the service account's client ID with the scope `https://www.googleapis.com/auth/gmail.send`.
   - In Convex set `GMAIL_SENDER` (the Workspace address to send from), optional `GMAIL_SENDER_NAME`, `GOOGLE_SA_EMAIL` (`client_email`) and `GOOGLE_SA_PRIVATE_KEY` (`private_key`).
5. **People and templates** (Convex dashboard → Functions, or the terminal):
   ```bash
   npx convex run setup:seedTemplates
   npx convex run setup:addPerson '{"name":"Priya Sharma","email":"priya@nobroker.in","role":"vh","vertical":"North","referralsVhKey":"VH-12"}'
   npx convex run setup:addPerson '{"name":"Head of Branding","email":"…","role":"branding"}'
   npx convex run setup:addPerson '{"name":"Suraj Mudaliar","email":"…","role":"leadership","isApprover":true}'
   npx convex run setup:addPerson '{"name":"…","email":"…","role":"staff","superAdmin":true}'
   npx convex run setup:addPerson '{"name":"…","email":"…","role":"payouts"}'   # also crm, banking_alliance, collections
   npx convex run setup:addPerson '{"name":"Adityaman Patra","email":"adityaman.patra@nobroker.in","role":"leadership"}'
   ```
   VHs get VH360 only; everyone else gets NB 360 and VH360. Pass `"apps":["vh360"]` to choose, or `"access":false` to remove both. The eight starter templates are drafts: Branding edits each one and sends it for approval.
6. **Vercel, NB 360 (retired; NB 360 now runs on Cloudflare)** (project `nb-360`, nbloans-nb360.vercel.app, framework Vite):
   - Build command: `npx convex deploy --cmd 'npm run typecheck && npm run build:nb360' --cmd-url-env-var-name VITE_CONVEX_URL` (deploys the NB 360 Convex project and passes its address to the build)
   - Output directory: `dist/nb360`
   - Environment variables: `CONVEX_DEPLOY_KEY` (Sensitive, Production; the NB 360 Convex project's production deploy key) and `VITE_CLERK_PUBLISHABLE_KEY` (the "NB360" Clerk app).
   - In the NB 360 Convex production deployment set `CLERK_JWT_ISSUER_DOMAIN=https://evolved-snail-2041.clerk.accounts.dev`, and in the "NB360" Clerk app turn on Integrations → Convex (it creates the `convex` token template).

7. **Vercel, VH360** (`nbloans-vh360`): build command `npm run build:vh360`, output `dist/vh360`, with its own Convex and Clerk settings. Hub tile in nb-hub's `apps.json`:
   ```json
   { "id": "vh360", "name": "VH360", "tagline": "Your referral milestones, payouts and updates", "url": "https://nbloans-vh360.vercel.app", "icon": "app" }
   ```

## For NB Referrals: sending milestones

`POST https://<deployment>.convex.site/referrals/milestone` with header `Authorization: Bearer <REFERRALS_WEBHOOK_SECRET>` and a JSON body:

```json
{
  "vhKey": "VH-12",
  "partnerRef": "P-881",
  "partnerName": "Sunrise Finserv",
  "stage": "paid_out",
  "payoutStage": "Stage 1",
  "amount": 5000,
  "reachedAt": 1764748800000
}
```

- `stage`: `leads_100`, `onboarded`, `business` or `paid_out`.
- `vhKey` (Referrals' VH id, matched to `people.referralsVhKey`) or `vhEmail`.
- `payoutStage` is required for `paid_out`; `amount` in rupees; `reachedAt` in ms, defaults to now.

Replies: `200 {"ok":true,"id":…,"duplicate":false}`; `400` with `problems` for a bad body; `401` for a wrong secret; `422 unknown_vh` when no active VH matches (add them with `setup:addPerson` and resend).

## Develop

```bash
npm install
npx convex dev        # terminal 1
npm run dev:vh360     # terminal 2, http://localhost:5173
npm run dev:nb360     # terminal 3, http://localhost:5174
# .env.local needs VITE_CONVEX_URL and VITE_CLERK_PUBLISHABLE_KEY
npm run typecheck
```

### People come from the NB360 Google Sheet

The `NB360` tab (A:C Name, Email ID, Role = department; E:H Name, Email ID, Role = admin / super_admin, Vertical)
is the source of truth. `apps-script/NB360_Directory.gs` (a standalone Apps Script project) posts the whole tab
to `POST /directory/sync` every 5 minutes. NB 360 adds or updates those people, removes access for anyone no
longer on the tab (never the super admin) and sends each new person their one Clerk invite. Admins of a vertical
act for that ticket team. The secret is `DIRECTORY_SECRET` on the Worker and `NB360_DIRECTORY_SECRET` in the
script's properties; `setupNB360DirectorySecret` creates it. The People tab is a read-only view of who has access.

### Tickets on the NB360 Google Sheet

`apps-script/NB360_Tickets.gs` (same Apps Script project and secret as the directory sync) reads every ticket from
`POST /directory/tickets` every 5 minutes and keeps one row per ticket on the Internal Tickets tab (gid 795793033):
new tickets are appended, changed ones updated in place. It writes the header row on an empty tab and refuses to
write under a different header. DSA (gid 292833829) and Branding Requests (gid 383447809) tabs come with those tickets.

## DSA help desk (public, /dsa)

DSAs raise queries at `https://nb360.nbloans.workers.dev/dsa` without signing in. Every DSA query goes to CRM.
CRM answers it in NB 360 like any ticket, and can pass it on to Payouts as a linked ticket. The DSA never sees
that linked ticket or any internal note.

- **Reference:** each query gets a reference like `DSAT000012-K7QM2X`, which works like a flight PNR. It is the
  DSAT number plus a random suffix, so nobody can find a ticket by counting. Staff see `DSAT000012`.
- **What the DSA can do with the reference:** see the status and answers, reply, and close the query with the
  same 0–5 TAT and quality rating as internal tickets. The browser also remembers the references it raised.
- **Answer target:** 2 days. The usual overdue notices and escalations then apply.
- **Rate limit:** each visitor gets 30 calls a minute.
- **On the sheet:** DSA tickets go to the DSA Tickets tab (gid 292833829) via `NB360_Tickets.gs`.
