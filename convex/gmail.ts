"use node";
/**
 * Sends one outbox email through Gmail on Google Workspace.
 *
 * Uses a Workspace service account with domain-wide delegation for the scope
 * https://www.googleapis.com/auth/gmail.send, impersonating GMAIL_SENDER.
 * Convex environment variables:
 *   GMAIL_SENDER                the Workspace address emails are sent from
 *   GMAIL_SENDER_NAME           optional display name, default "NB 360"
 *   GOOGLE_SA_EMAIL             service account client_email
 *   GOOGLE_SA_PRIVATE_KEY       service account private_key (PEM; \n escapes are fine)
 * Until these are set, emails stay queued with the reason shown in the outbox.
 */
import { createSign } from "node:crypto";
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";

const MAX_ATTEMPTS = 5;

export const send = internalAction({
  args: { sendId: v.id("emailSends") },
  handler: async (ctx, { sendId }) => {
    const msg = await ctx.runMutation(internal.emails.claimForSend, { sendId });
    if (!msg) return;

    const sender = process.env.GMAIL_SENDER;
    const saEmail = process.env.GOOGLE_SA_EMAIL;
    const saKey = process.env.GOOGLE_SA_PRIVATE_KEY?.replace(/\\n/g, "\n");
    if (!sender || !saEmail || !saKey) {
      // Not a failure of this email: keep it queued; the cron retries once Gmail is set up.
      await ctx.runMutation(internal.emails.recordResult, {
        sendId, ok: false, final: false, error: "Gmail sending is not configured yet",
      });
      return;
    }

    try {
      const token = await accessToken(saEmail, saKey, sender);
      const raw = mime({
        from: `${process.env.GMAIL_SENDER_NAME ?? "NB 360"} <${sender}>`,
        to: msg.to,
        subject: msg.subject,
        html: msg.html,
      });
      const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ raw }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`Gmail ${res.status}: ${body?.error?.message ?? "send failed"}`);
      await ctx.runMutation(internal.emails.recordResult, { sendId, ok: true, gmailMessageId: body.id, final: true });
    } catch (e) {
      const final = msg.attempts + 1 >= MAX_ATTEMPTS;
      await ctx.runMutation(internal.emails.recordResult, {
        sendId, ok: false, final, error: e instanceof Error ? e.message : String(e),
      });
    }
  },
});

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

async function accessToken(saEmail: string, key: string, subject: string) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: saEmail,
      sub: subject,
      scope: "https://www.googleapis.com/auth/gmail.send",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const jwt = `${header}.${claims}.${b64url(signer.sign(key))}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google token ${res.status}: ${body?.error_description ?? body?.error ?? "failed"}`);
  return body.access_token as string;
}

function mime(m: { from: string; to: string[]; subject: string; html: string }) {
  const subject = `=?UTF-8?B?${Buffer.from(m.subject).toString("base64")}?=`;
  const text = [
    `From: ${m.from}`,
    `To: ${m.to.join(", ")}`,
    `Subject: ${subject}`,
    "MIME-Version: 1.0",
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(m.html).toString("base64").replace(/.{76}/g, "$&\r\n"),
  ].join("\r\n");
  return b64url(text);
}
