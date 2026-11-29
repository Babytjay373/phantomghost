/* Uptrade payout service — the ONLY place your private key lives. Runs on a server you control
   (not Cloudflare, not me). The Worker calls this over HTTPS with a signed request; this service
   checks the signature, then actually sends USDT-TRC20 on-chain.

   IMPORTANT — read uptrade/payout-service/README.md before you rely on this with real money.
   I built this against TronWeb's documented API, and verified offline (address generation,
   derivation and validation) in my own environment. I could NOT test an actual on-chain transfer:
   my sandbox has no outbound access to a TRON node, so the build-sign-broadcast path below has
   never been run against a live network by me. Test it yourself, with a tiny real amount, sending
   to a SECOND wallet you also control, before you let it move money while you sleep. */
"use strict";
require("dotenv").config();
const http = require("http");
const crypto = require("crypto");
const TronWeb = require("tronweb");

const PORT = process.env.PORT || 8787;
const SHARED_SECRET = process.env.PAYOUT_SHARED_SECRET;
const PRIVATE_KEY = process.env.TRON_PRIVATE_KEY;
const USDT_CONTRACT = process.env.USDT_TRC20_CONTRACT || "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t"; // mainnet USDT
const FULL_HOST = process.env.TRON_FULL_HOST || "https://api.trongrid.io";
const USDT_DECIMALS = 6;

if (!SHARED_SECRET) { console.error("Set PAYOUT_SHARED_SECRET in .env — see .env.example"); process.exit(1); }
if (!PRIVATE_KEY) { console.error("Set TRON_PRIVATE_KEY in .env — see .env.example. Never commit this file."); process.exit(1); }

const tronWeb = new TronWeb({ fullHost: FULL_HOST, privateKey: PRIVATE_KEY });

function verifySignature(rawBody, signatureHex) {
  if (!signatureHex) return false;
  const expected = crypto.createHmac("sha512", SHARED_SECRET).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "hex"), b = Buffer.from(String(signatureHex), "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* amount is a decimal quantity of USDT (e.g. 12.5), not the on-chain smallest unit. */
async function sendUsdtTrc20(toAddress, amount) {
  if (!tronWeb.isAddress(toAddress)) throw new Error("Not a valid TRON address: " + toAddress);
  const amountSun = Math.round(amount * Math.pow(10, USDT_DECIMALS));
  if (!(amountSun > 0)) throw new Error("Amount must be positive.");
  const fromAddress = tronWeb.address.fromPrivateKey(PRIVATE_KEY);
  const { transaction } = await tronWeb.transactionBuilder.triggerSmartContract(
    USDT_CONTRACT,
    "transfer(address,uint256)",
    { feeLimit: 50_000_000, callValue: 0 },
    [{ type: "address", value: toAddress }, { type: "uint256", value: amountSun }],
    fromAddress
  );
  const signed = await tronWeb.trx.sign(transaction, PRIVATE_KEY);
  const receipt = await tronWeb.trx.sendRawTransaction(signed);
  if (!receipt || receipt.result !== true) throw new Error("Broadcast failed: " + JSON.stringify(receipt));
  return receipt.txid;
}

const server = http.createServer((req, res) => {
  if (req.method !== "POST" || req.url !== "/payout") {
    res.writeHead(404, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: false, error: "Not found" }));
  }
  let body = "";
  req.on("data", (c) => { body += c; if (body.length > 1e5) req.destroy(); });
  req.on("end", async () => {
    res.setHeader("Content-Type", "application/json");
    if (!verifySignature(body, req.headers["x-signature"])) {
      res.writeHead(401);
      return res.end(JSON.stringify({ ok: false, error: "Bad signature" }));
    }
    let payload;
    try { payload = JSON.parse(body); } catch (e) {
      res.writeHead(400);
      return res.end(JSON.stringify({ ok: false, error: "Bad JSON" }));
    }
    if (payload.coin !== "usdt") {
      res.writeHead(400);
      return res.end(JSON.stringify({ ok: false, error: "This service only handles USDT-TRC20 right now." }));
    }
    console.log(new Date().toISOString(), "payout request", payload.orderId, payload.coinQty, "USDT ->", payload.wallet);
    try {
      const txid = await sendUsdtTrc20(payload.wallet, payload.coinQty);
      console.log(new Date().toISOString(), "SENT", payload.orderId, "txid", txid);
      res.writeHead(200);
      res.end(JSON.stringify({ ok: true, txid }));
    } catch (e) {
      console.error(new Date().toISOString(), "FAILED", payload.orderId, e.message);
      res.writeHead(200);   // still 200 so the Worker reads the JSON body and falls back to manual payout
      res.end(JSON.stringify({ ok: false, error: e.message }));
    }
  });
});

server.listen(PORT, () => console.log("Uptrade payout service listening on :" + PORT));
