/* Uptrade — Morapay-hosted end-user KYC. Morapay collects and verifies the ID documents on their
   own hosted flow; Uptrade never sees or stores a document, only a session id and a status.
   Docs: docs.morapay.io/api-reference/compliance/start-an-end-user-kyc-session.md and
   .../read-an-end-user-kyc-session.md

   NOTE: the documented response for starting a session returns only { status, redirect_url } —
   no session_id field. The read endpoint takes a session_id path param whose format matches the
   Idempotency-Key pattern exactly, so this treats the Idempotency-Key WE generate at start time as
   the session id for later lookup. This is inferred, not explicitly documented — confirm against a
   real response once KYB is approved and flag it to Morapay support if a lookup ever 404s. */
import { call } from "./morapay.js";

export function makeKycSessionId() {
  var chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  var bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  var out = "kyc_";
  for (var i = 0; i < 20; i++) out += chars[bytes[i] % chars.length];
  return out;
}

export async function startKycSession(env, email) {
  var sessionId = makeKycSessionId();
  var data = await call(env, "POST", "/v2/kyc", { email: email, country: "GH", fiat_code: env.FIAT || "GHS" }, { "Idempotency-Key": sessionId });
  return { sessionId: sessionId, status: data.status, redirectUrl: data.redirect_url };
}

export async function readKycSession(env, sessionId) {
  var data = await call(env, "GET", "/v2/kyc/" + encodeURIComponent(sessionId));
  return { sessionId: sessionId, status: data.status, redirectUrl: data.redirect_url };
}
