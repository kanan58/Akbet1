import { HttpError } from "../lib/db.js";
import { getAppEnv } from "../mode.js";

// Sends the 6-digit code by email through Resend's HTTP API (https://resend.com), so no extra npm package is needed.
//   RESEND_API_KEY   API key
//   EMAIL_FROM       a sender on a domain verified in Resend, e.g. "AKbet <no-reply@yourdomain.com>"
// Outside production, with no key set, the code is printed to the server log so sign-up can be tried locally.
export async function sendOtpEmail(to: string, code: string, purpose: "register" | "reset_password"): Promise<void> {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!key || !from) {
    if (getAppEnv() === "production") throw new HttpError(503, "Email verification is temporarily unavailable. Try again later.", "EMAIL_UNAVAILABLE");
    console.log(JSON.stringify({ severity: "INFO", message: "DEV ONLY: email not configured, code not sent", to, code }));
    return;
  }

  const subject = purpose === "register" ? "Your AKbet verification code" : "Your AKbet password reset code";
  const intro = purpose === "register" ? "Use this code to finish creating your account." : "Use this code to reset your password.";
  const text = `${intro}\n\nCode: ${code}\n\nIt expires in 10 minutes. If you did not ask for it, ignore this email and nobody can use it.`;
  const html = `<p>${intro}</p><p style="font-size:24px;letter-spacing:4px"><b>${code}</b></p><p>It expires in 10 minutes. If you did not ask for it, ignore this email.</p>`;

  let r: Response;
  try {
    r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [to], subject, text, html }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e: any) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "Email send error", detail: String(e?.name ?? e).slice(0, 80) }));
    throw new HttpError(503, "Could not send the email. Try again in a moment.", "EMAIL_UNAVAILABLE");
  }
  if (!r.ok) {
    console.warn(JSON.stringify({ severity: "WARNING", message: "Email provider rejected the message", status: r.status }));
    throw new HttpError(503, "Could not send the email. Try again in a moment.", "EMAIL_UNAVAILABLE");
  }
}
