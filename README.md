# NB 360

The 360-degree view of NoBroker Loans for VHs and the internal teams: referral milestones and payouts, one feed of updates across the NB Hub apps, and templated Gmail emails. One tile on the [NB Hub](https://github.com/thegreatloanshark/nb-hub), with its own repo and Vercel deploy.

Stack: Vite + React, [Convex](https://convex.dev) (the shared `nb-core` project), Clerk sign-in, Gmail API on Google Workspace.

## What is built (Phases 1–2 of the brief)

| Screen | Who | What |
|---|---|---|
| My milestones | VHs (internal team sees every VH, with a VH filter) | Each referred partner: 100 leads → onboarded → first business → paid out, with dates and email status |
| Feed | Everyone with NB 360 | Events from all sources, newest first, filter by source. VHs do not see other VHs' referral events |
| Payout approvals | Super admin | Paid-out stages wait here; approving emails the VH |
| Email templates | Branding edits, leadership approves | Template editor with `{{fields}}` and live preview; any edit sends it back for approval |
| Outbox | Branding, leadership, internal team | Every send with status, reason and Gmail message id; retry failed sends |

Rules the code enforces:

- Only people in the `people` table with `"nb360"` in `apps` can open it. Ben and Huma are not added.
- Emails go out only from **approved** templates. Emails raised before approval wait in the outbox and are released the moment the template is approved.
- Paid-out stages are never emailed before the super admin approves them.
- Referrals can resend the same milestone safely; it is stored once.

Not built yet (later phases): Catalog review, Wall Kit events, creative request form and My requests (needs CreateE), NB Live, Socials.

## The shared Convex schema

`convex/schema.ts` is the whole `nb-core` schema v2 (Wall Kit, NB 360 and CreateE tables). Convex deploys schema and functions from one codebase, so **only one repo can deploy to `nb-core`**. It lives here because NB 360 is the first app with a backend. When Wall Kit or CreateE start writing to it, move `convex/` into its own `nb-core` repo (or have those apps add their functions here); deploying a different `convex/` folder to the same project from another repo would delete NB 360's functions.

Small additions to v2, marked `v2+` in the schema: `people.superAdmin`, a `super_admin` approval gate, and `error`, `attempts`, `leaseUntil` on `emailSends`.

## Set up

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
   ```
   Add `"access":false` to remove someone's NB 360 access. The eight starter templates are drafts: Branding edits each one and sends it for approval.
6. **Vercel**: import this repo, framework Vite, and set `VITE_CONVEX_URL` and `VITE_CLERK_PUBLISHABLE_KEY`. Name the project `nbloans-360` to get `nbloans-360.vercel.app`.
7. **Hub tile**: add this to `apps.json` in nb-hub:
   ```json
   { "id": "nb360", "name": "NB 360", "tagline": "Milestones, updates and emails in one place", "url": "https://nbloans-360.vercel.app", "icon": "app" }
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
npm run dev           # terminal 2, with VITE_CONVEX_URL and VITE_CLERK_PUBLISHABLE_KEY in .env.local
npm run typecheck
```
