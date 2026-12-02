/* Uptrade — sell page. Customer deposits USDT, gets paid out to a bank account or mobile money
   (MTN, Telecel, AirtelTigo). No account needed, no wallet to paste — we hand them a deposit
   address. Only USDT is sellable right now; see worker/README.md's "Sell crypto for cash"
   section for why BTC isn't (Morapay's crypto-collections only confirm USDC/USDT deposit support). */
(function () {
  "use strict";
  var CFG = window.UPTRADE || {};
  var MIN = CFG.minUsd || 3, MAX = CFG.maxUsd || 500;
  var $ = function (s) { return document.querySelector(s); };
  var rates = null;

  $("#coin-amt").placeholder = "e.g. 50";
  $("#amt-range").textContent = "Between roughly $" + MIN + " and $" + MAX + " worth.";

  function apiBase() {
    if (CFG.apiBase) return CFG.apiBase.replace(/\/$/, "");
    return (CFG.ratesUrl || "").replace(/\/rates\/?$/, "");
  }
  function fiat() { return (rates && rates.fiat) || CFG.fiat || "GHS"; }
  function f2(n) { return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

  function loadRates() {
    if (!CFG.ratesUrl) return estimate();
    fetch(CFG.ratesUrl)
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (d) { if (d.error) throw 0; rates = d; estimate(); })
      .catch(function () { rates = null; estimate(); });
  }
  loadRates(); setInterval(loadRates, 30000);

  function num(v) { var n = parseFloat(String(v).replace(/,/g, "")); return isFinite(n) ? n : NaN; }
  function checkAmount() {
    var a = num($("#coin-amt").value), h = $("#amt-h");
    if (!$("#coin-amt").value.trim()) { h.className = "hint"; h.textContent = ""; return null; }
    if (!isFinite(a) || a <= 0) { h.className = "hint bad"; h.textContent = "Enter how much USDT you're selling."; return null; }
    h.className = "hint"; h.textContent = "";
    return a;
  }
  function estimate() {
    var a = checkAmount(), v = $("#est-v"), n = $("#est-n");
    var q = rates && rates.usdt;
    if (!CFG.ratesUrl) { v.textContent = "—"; n.textContent = "Live rates aren't connected yet."; return; }
    if (!q || !isFinite(q.ref)) { v.textContent = "—"; n.textContent = "Live rate unavailable right now."; return; }
    var margin = isFinite(rates.marginPct) ? rates.marginPct : 0;
    var line = "Priced off today's rate, minus our margin. Updated live.";
    if (!a) { v.textContent = "—"; n.textContent = line; return; }
    var payout = a * q.ref * (1 - margin / 100);
    v.textContent = fiat() + " " + f2(payout);
    n.textContent = line;
  }
  $("#coin-amt").addEventListener("input", estimate);

  /* destination: bank vs mobile money */
  function payoutMethod() { return $("#payout-momo").checked ? "momo" : "bank"; }
  function renderPayoutFields() {
    var m = payoutMethod();
    $("#bank-fields").hidden = m !== "bank";
    $("#momo-fields").hidden = m !== "momo";
  }
  document.querySelectorAll('input[name="payout"]').forEach(function (r) { r.addEventListener("change", renderPayoutFields); });
  renderPayoutFields();

  function say(t, info) { var m = $("#msg"); m.textContent = t; m.className = "msg" + (info ? " info" : ""); }

  $("#go").addEventListener("click", function () {
    var who = $("#who").value.trim(), reach = $("#reach").value.trim();
    if (!who || !reach) return say("Add your name and how to reach you.");
    var coinAmt = checkAmount();
    if (!coinAmt) return say("Enter how much USDT you're selling.");

    var body = { coin: "usdt", coinAmt: coinAmt, contact: reach, payoutMethod: payoutMethod() };
    if (payoutMethod() === "bank") {
      var bankCode = $("#bank-code").value.trim(), accountNumber = $("#account-number").value.trim();
      if (!bankCode || !accountNumber) return say("Add your bank and account number.");
      body.bankCode = bankCode; body.accountNumber = accountNumber;
    } else {
      var phoneNumber = $("#phone-number").value.trim(), carrier = $("#carrier").value;
      if (!phoneNumber) return say("Add your mobile money number.");
      body.phoneNumber = phoneNumber; body.carrier = carrier;
    }

    if (!apiBase()) return say("This page isn't connected to the sell service yet (set apiBase or ratesUrl in config.js).");

    var btn = $("#go");
    btn.classList.add("loading"); btn.disabled = true;
    say("");
    fetch(apiBase() + "/sell-order", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) { btn.classList.remove("loading"); btn.disabled = false; return say(res.body.error || "Could not create the sell order."); }
        window.location.href = "sell-order.html#" + encodeURIComponent(res.body.id);
      })
      .catch(function () { btn.classList.remove("loading"); btn.disabled = false; say("Could not reach the sell service. Try again shortly."); });
  });
})();
