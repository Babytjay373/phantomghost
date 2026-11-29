/* Uptrade — asks YOUR payout service to send coin. The private key never touches Cloudflare:
   it lives only on the small service you run yourself (see ../payout-service/). This just sends
   it a signed instruction over HTTPS and trusts it to do the actual sending. */
import { hmacSha512Hex } from "./paystack.js";

export async function requestPayout(env, order) {
  if (!env.PAYOUT_SERVICE_URL || !env.PAYOUT_SHARED_SECRET) {
    return { ok: false, error: "Payout service isn't configured (PAYOUT_SERVICE_URL / PAYOUT_SHARED_SECRET)." };
  }
  var payload = JSON.stringify({ orderId: order.id, coin: order.coin, wallet: order.wallet, coinQty: order.coinQty });
  var sig = await hmacSha512Hex(env.PAYOUT_SHARED_SECRET, payload);
  try {
    var res = await fetch(env.PAYOUT_SERVICE_URL, { method: "POST", headers: { "Content-Type": "application/json", "X-Signature": sig }, body: payload });
    var json = await res.json().catch(function () { return {}; });
    if (!res.ok || !json.ok) return { ok: false, error: json.error || ("payout service responded " + res.status) };
    return { ok: true, txid: json.txid || null };
  } catch (e) {
    return { ok: false, error: "Could not reach the payout service." };
  }
}
