/* Uptrade — sell order status page. Polls the Worker's GET /sell-order/:id and shows plain-
   language progress. Reached from sell.html#UPS-AB12CD, or by typing a reference into the box. */
(function () {
  "use strict";
  var CFG = window.UPTRADE || {};
  var $ = function (s) { return document.querySelector(s); };

  function apiBase() {
    if (CFG.apiBase) return CFG.apiBase.replace(/\/$/, "");
    return (CFG.ratesUrl || "").replace(/\/rates\/?$/, "");
  }

  var STATUS = {
    awaiting_deposit: {
      cls: "st-waiting", badge: "Waiting for deposit",
      title: "Send your USDT to the address below",
      lede: function () { return "Once it's confirmed on-chain, we sell it and pay you out automatically — usually within minutes."; },
      pay: true
    },
    paid_out: {
      cls: "st-paid", badge: "Paid",
      title: "Paid",
      lede: function (o) { return "Your deposit was confirmed and " + o.payCurrency + " " + f2(o.payoutFiatAmount) + " was paid out."; },
      pay: false
    },
    awaiting_manual_payout: {
      cls: "st-manual", badge: "Deposit received",
      title: "Deposit received — paying out shortly",
      lede: function () { return "We've got your deposit safely. This one needs a quick manual check before it's paid out, so you'll hear from us shortly rather than instantly."; },
      pay: false
    },
    expired: {
      cls: "st-expired", badge: "Expired",
      title: "This deposit window expired",
      lede: function () { return "Sell orders need the deposit to arrive within an hour of the quote. Start a new one from the sell page to get a fresh quote."; },
      pay: false
    }
  };

  function f2(n) { return Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

  var timer = null, tries = 0;
  var MAX_TRIES = 300;   // ~20 minutes at 4s, so a forgotten tab doesn't poll forever

  function render(o) {
    var card = $("#card"), badge = $("#badge"), s = STATUS[o.status];
    card.classList.add("show");
    $("#err").textContent = "";
    if (!s) {
      badge.className = "badge"; $("#badge-t").textContent = o.status;
      $("#h1").textContent = "Status: " + o.status;
      $("#lede").textContent = "";
      $("#pay-box").hidden = true; $("#pb-warn").hidden = true;
      return;
    }
    card.className = "card show " + s.cls;
    badge.className = "badge";
    $("#badge-t").textContent = s.badge;
    $("#h1").textContent = s.title;
    $("#lede").textContent = s.lede(o);

    if (s.pay && o.depositAddress) {
      $("#pay-box").hidden = false; $("#pb-warn").hidden = false;
      $("#pb-amt").textContent = f2(o.depositAmount) + " " + o.coin.toUpperCase();
      $("#pb-addr").textContent = o.depositAddress;
      $("#pb-payout").textContent = o.payCurrency + " " + f2(o.payoutFiatAmount);
    } else {
      $("#pay-box").hidden = true; $("#pb-warn").hidden = true;
    }

    $("#updated").textContent = "Last checked " + new Date().toLocaleTimeString();
  }

  function stopPolling() { if (timer) { clearInterval(timer); timer = null; } }

  function check(id) {
    if (!apiBase()) { $("#err").textContent = "This page isn't connected to the sell service yet (set apiBase or ratesUrl in config.js)."; return; }
    fetch(apiBase() + "/sell-order/" + encodeURIComponent(id))
      .then(function (r) {
        if (r.status === 404) { stopPolling(); $("#card").className = "card show st-notfound"; $("#badge-t").textContent = "Not found"; $("#h1").textContent = "No sell order with that reference"; $("#lede").textContent = "Double-check the reference, or it may be more than a day old."; $("#pay-box").hidden = true; $("#pb-warn").hidden = true; $("#updated").textContent = ""; return null; }
        if (!r.ok) throw new Error("Server error (" + r.status + ")");
        return r.json();
      })
      .then(function (o) {
        if (!o) return;
        render(o);
        if (o.status === "paid_out" || o.status === "expired") stopPolling();
        if (++tries >= MAX_TRIES) stopPolling();
      })
      .catch(function () { $("#err").textContent = "Couldn't reach the sell service. We'll keep trying."; });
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
    var addr = $("#pb-addr").textContent, btn = $("#pb-copy");
    (navigator.clipboard ? navigator.clipboard.writeText(addr) : Promise.reject())
      .then(function () { btn.textContent = "Copied"; setTimeout(function () { btn.textContent = "Copy deposit address"; }, 1500); })
      .catch(function () { btn.textContent = "Copy failed — select it manually"; });
  });

  var initial = location.hash.replace(/^#/, "");
  if (initial) start(initial);
})();
