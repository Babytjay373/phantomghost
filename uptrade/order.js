/* Uptrade — order status page. Polls the Worker's GET /order/:id and shows plain-language progress.
   Works from a link like order.html#UPT-AB12CD, or by typing a reference into the box. */
(function () {
  "use strict";
  var CFG = window.UPTRADE || {};
  var $ = function (s) { return document.querySelector(s); };

  function apiBase() {
    if (CFG.apiBase) return CFG.apiBase.replace(/\/$/, "");
    return (CFG.ratesUrl || "").replace(/\/rates\/?$/, "");
  }

  var MORAPAY_API = "https://api.morapay.io";

  var STATUS = {
    pending_payment: {
      cls: "st-pending", badge: "Waiting for payment",
      title: "Pay to confirm your order",
      lede: function (o) { return "Enter the Mobile Money number to pay from below, then approve the prompt on that phone within 15 minutes of your order."; },
      step: 1
    },
    sent: {
      cls: "st-sent", badge: "Sent",
      title: "On its way to your wallet",
      lede: function (o) { return "Payment confirmed and " + fmtCoin(o) + " sent to your wallet."; },
      step: 3
    },
    awaiting_manual_payout: {
      cls: "st-manual", badge: "Payment received",
      title: "Payment confirmed — sending shortly",
      lede: function (o) { return "We've got your payment. This order needs a quick manual check before it's sent, so you'll hear from us shortly rather than instantly."; },
      step: 2
    },
    expired: {
      cls: "st-expired", badge: "Expired",
      title: "This quote has expired",
      lede: function () { return "Orders lock a rate for 15 minutes. This one wasn't paid in time. Start a new order from the buy page to get a fresh quote."; },
      step: 0
    },
    kept: {
      cls: "st-sent", badge: "Kept",
      title: "Credited to your Uptrade balance",
      lede: function (o) { return "Payment confirmed and " + fmtCoin(o) + " credited to your Uptrade balance."; },
      step: 3
    }
  };

  function fmtCoin(o) {
    // A converted order delivers a different coin/amount than the one priced — show the real
    // delivered figures once they're known (after it's actually sent), the estimate until then.
    if (o.deliveredQty && o.deliveredCoin) return Number(o.deliveredQty).toLocaleString("en-US", { maximumFractionDigits: o.deliveredCoin === "btc" ? 8 : 6 }) + " " + o.deliveredCoin.toUpperCase();
    var coin = o.convertTo || o.coin, dp = coin === "btc" ? 8 : 6;
    return Number(o.coinQty).toLocaleString("en-US", { maximumFractionDigits: dp }) + " " + coin.toUpperCase() + (o.convertTo ? " (converted from " + o.coin.toUpperCase() + ")" : "");
  }

  var timer = null, tries = 0, currentOrder = null;
  var MAX_TRIES = 300; // ~20 minutes at 4s, so a forgotten tab doesn't poll forever

  function render(o) {
    var card = $("#card"), badge = $("#badge"), s = STATUS[o.status];
    card.classList.add("show");
    $("#err").textContent = "";
    if (!s) {
      badge.className = "badge"; $("#badge-t").textContent = o.status;
      $("#h1").textContent = "Status: " + o.status;
      $("#lede").textContent = "";
      $("#pay-box").hidden = true; $("#txid").hidden = true;
      return;
    }
    card.className = "card show " + s.cls;
    badge.className = "badge";
    $("#badge-t").textContent = s.badge;
    $("#h1").textContent = s.title;
    $("#lede").textContent = s.lede(o);

    ["s1", "s2", "s3"].forEach(function (id, i) { $("#" + id).classList.toggle("on", s.step > i); });

    var payBox = $("#pay-box");
    if (o.status === "pending_payment") {
      payBox.hidden = false;
      $("#pb-ref").textContent = o.id;
      $("#pb-amt").textContent = o.payCurrency + " " + Number(o.payAmount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      $("#pb-coin").textContent = fmtCoin(o);
    } else {
      payBox.hidden = true;
    }

    var txidEl = $("#txid");
    if (o.txid) { txidEl.hidden = false; txidEl.textContent = "Morapay reference: " + o.txid; }
    else { txidEl.hidden = true; }

    if (o.status === "pending_payment" && o.morapaySessionId && o.morapaySessionSecret) {
      currentOrder = o;
      $("#pay-form-wrap").hidden = false;
    } else {
      $("#pay-form-wrap").hidden = true;
    }

    $("#updated").textContent = "Last checked " + new Date().toLocaleTimeString();
  }

  function stopPolling() { if (timer) { clearInterval(timer); timer = null; } }

  function check(id) {
    if (!apiBase()) { $("#err").textContent = "This page isn't connected to the order service yet (set apiBase or ratesUrl in config.js)."; return; }
    fetch(apiBase() + "/order/" + encodeURIComponent(id))
      .then(function (r) {
        if (r.status === 404) { stopPolling(); $("#card").className = "card show st-notfound"; $("#badge-t").textContent = "Not found"; $("#h1").textContent = "No order with that reference"; $("#lede").textContent = "Double-check the reference, or it may be more than a day old."; $("#pay-box").hidden = true; $("#txid").hidden = true; $("#updated").textContent = ""; return null; }
        if (!r.ok) throw new Error("Server error (" + r.status + ")");
        return r.json();
      })
      .then(function (o) {
        if (!o) return;
        render(o);
        if (o.status === "sent" || o.status === "kept" || o.status === "expired") stopPolling();
        if (++tries >= MAX_TRIES) stopPolling();
      })
      .catch(function () { $("#err").textContent = "Couldn't reach the order service. We'll keep trying."; });
  }

  function start(id) {
    id = (id || "").trim().toUpperCase();
    if (!id) return;
    stopPolling(); tries = 0;
    location.hash = id;
    $("#oid").value = id;
    check(id);
    timer = setInterval(function () { check(id); }, 4000);
  }

  /* ── pay now: talks directly to Morapay's public API with the checkout session_secret.
     This never touches Uptrade's own API keys — session_secret is a short-lived, scoped
     credential meant to be used from the browser, per Morapay's own docs.

     Field names here are taken from Morapay's own published schema for this endpoint
     (docs.morapay.io/api-reference/public/start-checkout-payment): method is one of
     "card" | "mobile_money" | "bank_transfer", and the phone field is literally named
     `phone` — NOT `phone_number`, which this code used to send. That extra/misnamed field
     would get rejected outright, since Morapay's schema has additionalProperties:false. ── */
  function methodChoice() { return $("#method-bank").checked ? "bank_transfer" : "mobile_money"; }
  function renderMethodFields() {
    var bank = methodChoice() === "bank_transfer";
    $("#momo-fields").hidden = bank; $("#bank-fields").hidden = !bank;
    $("#pay-go").textContent = bank ? "Pay by Bank" : "Pay with Mobile Money";
  }
  document.querySelectorAll('input[name="pay-method"]').forEach(function (r) { r.addEventListener("change", renderMethodFields); });

  function payNow() {
    var o = currentOrder, btn = $("#pay-go"), err = $("#pay-err"), method = methodChoice();
    err.textContent = "";
    if (!o) return;
    var body = { method: method, session_secret: o.morapaySessionSecret };
    if (method === "mobile_money") {
      var phone = $("#pay-phone").value.trim();
      if (!/^\+?[0-9]{9,15}$/.test(phone.replace(/\s+/g, ""))) { err.textContent = "Enter a valid phone number, with country code."; return; }
      body.phone = phone;
    } else {
      var email = $("#pay-email").value.trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) { err.textContent = "Enter a valid email."; return; }
      body.email = email;
    }
    btn.disabled = true; btn.textContent = method === "mobile_money" ? "Sending prompt…" : "Opening bank payment…";
    var idem = o.id + "-pay-" + Date.now();
    fetch(MORAPAY_API + "/v2/public/checkouts/" + encodeURIComponent(o.morapaySessionId) + "/pay", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": idem },
      body: JSON.stringify(body)
    })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok || !res.body || !res.body.data) throw new Error((res.body && res.body.error && res.body.error.message) || "Could not start the payment.");
        var payment = res.body.data;
        if (payment.redirect_url) {
          // Bank/card rails are redirect-based: send the customer to Morapay's hosted page,
          // they come back here (same order reference) once it's done.
          window.location.href = payment.redirect_url;
          return;
        }
        btn.textContent = "Check your phone…";
        err.textContent = "";
        $("#pay-hint").textContent = "Approve the Mobile Money prompt on " + body.phone + ". This page updates automatically once it's confirmed.";
        // Async rails (mobile money) need an explicit confirm call before Morapay finalizes the payment.
        return fetch(MORAPAY_API + "/v2/payments/" + encodeURIComponent(payment.id) + "/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json", "Idempotency-Key": idem + "-confirm" },
          body: JSON.stringify({ session_secret: o.morapaySessionSecret })
        });
      })
      .then(function (r) { return r && r.json(); })
      .catch(function (e) {
        btn.disabled = false; btn.textContent = method === "mobile_money" ? "Pay with Mobile Money" : "Pay by Bank";
        err.textContent = e.message || "Something went wrong. You can try again.";
      });
  }
  $("#pay-form").addEventListener("submit", function (e) { e.preventDefault(); payNow(); });
  renderMethodFields();

  $("#lookup").addEventListener("submit", function (e) { e.preventDefault(); start($("#oid").value); });
  $("#pb-copy").addEventListener("click", function () {
    var ref = $("#pb-ref").textContent, btn = $("#pb-copy");
    (navigator.clipboard ? navigator.clipboard.writeText(ref) : Promise.reject())
      .then(function () { btn.textContent = "Copied"; setTimeout(function () { btn.textContent = "Copy reference"; }, 1500); })
      .catch(function () { btn.textContent = "Copy failed — select it manually"; });
  });

  var initial = location.hash.replace(/^#/, "");
  if (initial) start(initial);
})();
