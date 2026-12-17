/* Uptrade — gift card sell desk. Reads /giftcard-rates, creates /giftcard-order, tracks orders. */
(function () {
  "use strict";
  var CFG = window.UPTRADE || {};
  var $ = function (s) { return document.querySelector(s); };

  function apiBase() {
    if (CFG.apiBase) return CFG.apiBase.replace(/\/$/, "");
    return (CFG.ratesUrl || "").replace(/\/rates\/?$/, "");
  }

  var cards = [], byId = {}, fiat = "GHS";
  var QUICK = [10, 25, 50, 100, 200, 500];

  function fmt(n) { return fiat + " " + Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 }); }
  function setMsg(text, ok) { var m = $("#gc-msg"); m.textContent = text || ""; m.className = "msg" + (ok ? " ok" : ""); }
  function btnLoading(on) { var b = $("#gc-go"); b.disabled = !!on; b.textContent = on ? "Sending…" : "Get paid"; }

  function chosen() { return byId[$("#gc-card").value]; }

  function renderPayout() {
    var c = chosen(); if (!c) return;
    $("#gc-rate").textContent = "Rate: " + fmt(c.rate) + " per $1 · cards from $" + c.minUsd + " to $" + c.maxUsd;
    var face = parseFloat($("#gc-face").value);
    $("#gc-payout").textContent = (isFinite(face) && face > 0) ? fmt(face * c.rate) : "—";
    var chips = QUICK.filter(function (v) { return v >= c.minUsd && v <= c.maxUsd; });
    $("#gc-chips").innerHTML = chips.map(function (v) {
      return '<button class="chip-btn' + (face === v ? " on" : "") + '" type="button" data-amt="' + v + '">$' + v + "</button>";
    }).join("");
  }

  function loadRates() {
    fetch(apiBase() + "/giftcard-rates").then(function (r) { return r.json(); }).then(function (d) {
      cards = d.cards || []; fiat = d.fiat || "GHS";
      byId = {}; cards.forEach(function (c) { byId[c.id] = c; });
      $("#gc-card").innerHTML = cards.map(function (c) {
        return '<option value="' + c.id + '">' + c.name + " — " + fmt(c.rate) + " / $1</option>";
      }).join("");
      $("#gc-rate-list").innerHTML = cards.map(function (c) {
        return '<div class="rate-row"><div class="nm"><div class="dot">' + c.name.charAt(0) + '</div><div><b>' + c.name + "</b><span>" + c.tag + '</span></div></div><div class="rt"><b>' + fmt(c.rate) + "</b><span>per $1</span></div></div>";
      }).join("");
      renderPayout();
    }).catch(function () {
      $("#gc-rate-list").innerHTML = '<div class="rate-row"><span>Rates unavailable right now — try again shortly.</span></div>';
    });
  }

  $("#gc-card").addEventListener("change", renderPayout);
  $("#gc-face").addEventListener("input", renderPayout);
  $("#gc-chips").addEventListener("click", function (e) {
    var b = e.target.closest("[data-amt]"); if (!b) return;
    $("#gc-face").value = b.getAttribute("data-amt");
    renderPayout();
  });
  document.querySelectorAll('input[name="gcpay"]').forEach(function (r) {
    r.addEventListener("change", function () {
      var momo = $("#gc-momo").checked;
      $("#gc-phone-wrap").hidden = !momo;
      $("#gc-wallet-wrap").hidden = momo;
    });
  });

  $("#gc-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var c = chosen();
    if (!c) return setMsg("Choose a gift card.");
    var face = parseFloat($("#gc-face").value);
    if (!isFinite(face) || face < c.minUsd || face > c.maxUsd) return setMsg("Amount must be between $" + c.minUsd + " and $" + c.maxUsd + ".");
    var code = $("#gc-code").value.trim();
    if (code.length < 6) return setMsg("Enter the gift card code(s).");
    var contact = $("#gc-contact").value.trim();
    if (!contact) return setMsg("Add a way to reach you (email or WhatsApp).");
    var method = document.querySelector('input[name="gcpay"]:checked').value;
    var body = { card: c.id, faceUsd: face, code: code, contact: contact, payoutMethod: method };
    if (method === "momo") {
      var phone = $("#gc-phone").value.replace(/\s+/g, "").trim();
      if (!/^\+?[0-9]{9,15}$/.test(phone)) return setMsg("Enter a valid mobile money number.");
      body.phone = phone;
    } else {
      var w = $("#gc-wallet").value.trim();
      if (!/^(0x[a-fA-F0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/.test(w)) return setMsg("Enter a valid USDT wallet address.");
      body.wallet = w;
    }
    setMsg(""); btnLoading(true);
    fetch(apiBase() + "/giftcard-order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (j) {
        if (!r.ok) throw new Error((j && j.error) || "Something went wrong (" + r.status + ").");
        return j;
      });
    }).then(function (order) {
      $("#gc-ref").textContent = order.id;
      $("#gc-success").hidden = false;
      $("#gc-form").hidden = true;
      try { localStorage.setItem("uptrade_gc_last", order.id); } catch (e) {}
      btnLoading(false);
    }).catch(function (err) {
      btnLoading(false);
      setMsg(err.message || "Something went wrong, try again.");
    });
  });

  $("#gc-copy").addEventListener("click", function () {
    var ref = $("#gc-ref").textContent, b = $("#gc-copy");
    (navigator.clipboard ? navigator.clipboard.writeText(ref) : Promise.reject())
      .then(function () { b.textContent = "copied"; setTimeout(function () { b.textContent = "copy"; }, 1500); })
      .catch(function () { b.textContent = "select it"; });
  });

  $("#gc-again").addEventListener("click", function (e) {
    e.preventDefault();
    $("#gc-success").hidden = true;
    $("#gc-form").hidden = false;
    $("#gc-code").value = ""; $("#gc-face").value = "";
    setMsg(""); renderPayout();
    $("#gc-card").focus();
  });

  var STATUS = { awaiting_review: "Under review", paid: "Paid — check your account", rejected: "Not accepted" };

  function track() {
    var ref = $("#gc-lookup").value.trim().toUpperCase();
    var msg = $("#gc-lookup-msg");
    msg.className = "msg"; msg.textContent = "";
    if (!/^GC-[A-Z0-9]{6}$/.test(ref)) { msg.textContent = "Enter a reference like GC-AB12CD."; return; }
    fetch(apiBase() + "/giftcard-order/" + encodeURIComponent(ref)).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (j) { if (!r.ok) throw new Error((j && j.error) || "Not found."); return j; });
    }).then(function (o) {
      msg.style.color = "var(--g)";
      msg.textContent = o.id + " · " + o.cardName + " $" + o.faceUsd + " · " + (STATUS[o.status] || o.status) + " · " + fmt(o.payoutFiat);
    }).catch(function (e) {
      msg.style.color = "var(--red)";
      msg.textContent = e.message || "Not found.";
    });
  }
  $("#gc-lookup-btn").addEventListener("click", track);
  $("#gc-lookup").addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); track(); } });

  loadRates();
  try {
    var last = localStorage.getItem("uptrade_gc_last");
    if (last) $("#gc-lookup").placeholder = "Track: " + last;
  } catch (e) {}
})();
