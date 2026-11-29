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

  var EXPLORERS = {
    usdt: function (txid) { return "https://tronscan.org/#/transaction/" + txid; }
  };

  var STATUS = {
    pending_payment: {
      cls: "st-pending", badge: "Waiting for payment",
      title: "Pay to confirm your order",
      lede: function (o) { return "Send the exact amount below via Mobile Money within 15 minutes of your order, using the reference as the payment description. We check this page every few seconds."; },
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
    }
  };

  function fmtCoin(o) {
    var dp = o.coin === "btc" ? 8 : 6;
    return Number(o.coinQty).toLocaleString("en-US", { maximumFractionDigits: dp }) + " " + o.coin.toUpperCase();
  }

  var timer = null, tries = 0;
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
    if (o.txid && EXPLORERS[o.coin]) {
      txidEl.hidden = false;
      txidEl.innerHTML = "Transaction: <a href=\"" + EXPLORERS[o.coin](o.txid) + "\" target=\"_blank\" rel=\"noopener\">" + o.txid + "</a>";
    } else {
      txidEl.hidden = true;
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
        if (o.status === "sent" || o.status === "expired") stopPolling();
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
