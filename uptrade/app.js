/* Uptrade — front-end logic. No backend: requests open the visitor's email or WhatsApp, pre-filled. */
(function () {
  "use strict";
  var CFG = window.UPTRADE || {};
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var COINS = [
    { k: "btc", sym: "BTC", name: "Bitcoin", net: "Bitcoin", re: /^(bc1[a-z0-9]{25,60}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/ },
    { k: "usdt", sym: "USDT", name: "Tether", net: "TRON (TRC-20)", re: /^T[1-9A-HJ-NP-Za-km-z]{33}$/ },
    { k: "usdt", sym: "USDT", name: "Tether", net: "Ethereum (ERC-20)", re: /^0x[a-fA-F0-9]{40}$/ }
  ];
  var BRANDS = ["Amazon", "Apple / iTunes", "Google Play", "Steam", "Visa / Mastercard gift", "Walmart", "Razer Gold", "Xbox", "PlayStation", "Nike", "Sephora", "Target", "eBay", "Nordstrom"];
  var rates = null;          // { fiat, usdt:{buy,sell}, btc:{buy,sell}, updated }
  var fetchedAt = 0;
  var mode = "buy";

  /* ── fill selects + chips ── */
  var coinSel = $("#coin");
  COINS.forEach(function (c, i) { var o = document.createElement("option"); o.value = i; o.textContent = c.name + " (" + c.sym + ") — " + c.net; coinSel.appendChild(o); });
  var brandSel = $("#brand");
  BRANDS.concat(["Other (ask us)"]).forEach(function (b) { var o = document.createElement("option"); o.textContent = b; brandSel.appendChild(o); });
  BRANDS.forEach(function (b) { var s = document.createElement("span"); s.className = "chip"; s.textContent = b; $("#brands").appendChild(s); });
  $("#y").textContent = new Date().getFullYear();

  /* ── nav ── */
  var nav = $("#nav"), menu = $("#menu");
  menu.addEventListener("click", function () { var o = nav.classList.toggle("open"); menu.setAttribute("aria-expanded", o); });
  $$("#links a").forEach(function (a) { a.addEventListener("click", function () { nav.classList.remove("open"); menu.setAttribute("aria-expanded", "false"); }); });

  /* ── live rates (from your rate service, built on Bybit P2P + your margin) ── */
  function fiat() { return (rates && rates.fiat) || CFG.fiat || "GHS"; }
  function f2(n) { return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function renderTicker() {
    var cells = [["usdt", "USDT", "buy"], ["usdt", "USDT", "sell"], ["btc", "Bitcoin", "buy"], ["btc", "Bitcoin", "sell"]], html = "";
    cells.forEach(function (c) {
      var q = rates && rates[c[0]];
      html += '<div class="p"><b>' + c[1] + (c[2] === "buy" ? " · you buy" : " · you sell") + '</b><span class="num">' + (q ? fiat() + " " + f2(q[c[2]]) : "—") + "</span></div>";
    });
    $("#prices").innerHTML = html;
  }
  function loadRates() {
    if (!CFG.ratesUrl) { renderTicker(); estimate(); return; }
    fetch(CFG.ratesUrl)
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (d) { if (d.error) throw 0; rates = d; fetchedAt = Date.now(); renderTicker(); estimate(); })
      .catch(function () { rates = null; renderTicker(); estimate(); });
  }
  renderTicker(); loadRates(); setInterval(loadRates, 30000);

  /* ── mode tabs ── */
  function setMode(m) {
    mode = m;
    $$(".tabs button").forEach(function (b) { b.setAttribute("aria-selected", b.dataset.m === m ? "true" : "false"); });
    $$("[data-for]").forEach(function (el) { el.hidden = el.dataset.for.split(" ").indexOf(m) < 0; });
    var sell = m === "sell";
    $("#amt-l").textContent = sell ? "You sell (amount of coin)" : "You pay (" + fiat() + ")";
    $("#amt").placeholder = sell ? "0.01" : "100";
    $("#est-l").textContent = sell ? "You receive (" + fiat() + ")" : "You receive";
    $("#go").textContent = "Request quote";
    $("#msg").textContent = ""; $("#msg").className = "msg"; $("#alt").innerHTML = "";
    estimate();
  }
  $$(".tabs button").forEach(function (b) { b.addEventListener("click", function () { setMode(b.dataset.m); }); });

  /* ── estimate ── */
  function num(v) { var n = parseFloat(String(v).replace(/,/g, "")); return isFinite(n) && n > 0 ? n : 0; }
  function quoteFor(c) { return rates && rates[c.k]; }
  function estimate() {
    if (mode === "gift") return;
    var sell = mode === "sell";
    $("#amt-l").textContent = sell ? "You sell (amount of coin)" : "You pay (" + fiat() + ")";
    $("#est-l").textContent = sell ? "You receive (" + fiat() + ")" : "You receive";
    var c = COINS[+coinSel.value], q = quoteFor(c), a = num($("#amt").value), v = $("#est-v"), n = $("#est-n");
    if (!CFG.ratesUrl) { v.textContent = "—"; n.textContent = "Live rates aren't connected yet. Set ratesUrl in config.js."; return; }
    if (!q) { v.textContent = "—"; n.textContent = "Live rate unavailable right now. Request a quote and we'll reply directly."; return; }
    var rate = sell ? q.sell : q.buy, age = Math.max(0, Math.round((Date.now() - fetchedAt) / 1000));
    var line = "Rate: 1 " + c.sym + " = " + fiat() + " " + f2(rate) + ". Updated " + age + "s ago. Final rate is confirmed in chat.";
    if (!a) { v.textContent = "—"; n.textContent = line; return; }
    v.textContent = sell ? fiat() + " " + f2(a * rate) : (a / rate).toLocaleString("en-US", { maximumFractionDigits: c.sym === "BTC" ? 8 : 2 }) + " " + c.sym;
    n.textContent = line;
  }
  setInterval(function () { if (rates && mode !== "gift") estimate(); }, 5000);
  coinSel.addEventListener("change", function () { estimate(); validateWallet(true); });
  $("#amt").addEventListener("input", estimate);

  /* ── wallet validation ── */
  function validateWallet(soft) {
    var w = $("#wallet").value.trim(), h = $("#wallet-h"), c = COINS[+coinSel.value];
    if (!w) { h.className = "hint"; h.textContent = "Double-check the address and network. Crypto sent to a wrong address can't be recovered."; return !soft ? false : true; }
    var ok = c.re.test(w);
    h.className = "hint " + (ok ? "ok" : "bad");
    h.textContent = ok ? "Looks like a valid " + c.net + " address. Still double-check it." : "This doesn't look like a " + c.net + " address. Check the coin and network.";
    return ok;
  }
  $("#wallet").addEventListener("input", function () { validateWallet(true); });

  /* ── submit → email / whatsapp / provider ── */
  function say(t, info) { var m = $("#msg"); m.textContent = t; m.className = "msg" + (info ? " info" : ""); }
  $("#form").addEventListener("submit", function (e) {
    e.preventDefault();
    var who = $("#who").value.trim(), reach = $("#reach").value.trim(), lines = [], subj;
    $("#alt").innerHTML = "";
    if (!who || !reach) return say("Add your name and how to reach you.");
    if (mode === "gift") {
      var gv = num($("#gval").value);
      if (!gv) return say("Enter the card value.");
      subj = "Gift card trade: " + brandSel.value + " " + gv + " " + $("#gcur").value;
      lines = ["Trade: Gift card", "Card: " + brandSel.value, "Value: " + gv + " " + $("#gcur").value, "Type: " + $("#gtype").value, "Get paid in: " + $("#gpay").value];
    } else {
      var c = COINS[+coinSel.value], a = num($("#amt").value);
      if (!a) return say("Enter an amount.");
      if (mode === "buy") {
        var w = $("#wallet").value.trim();
        if (!w) return say("Paste your wallet address.");
        if (!validateWallet()) return say("Fix the wallet address first. It doesn't match the " + c.net + " network.");
        if (typeof CFG.onRampUrl === "function") { window.location.href = CFG.onRampUrl({ coin: c.sym, amount: a, fiat: fiat(), wallet: w, network: c.net }); return; }
        subj = "Buy " + c.sym + ": " + fiat() + " " + a;
        lines = ["Trade: Buy crypto", "Coin: " + c.name + " (" + c.sym + ")", "Network: " + c.net, "Amount: " + fiat() + " " + a, "Rate shown: " + (quoteFor(c) ? fiat() + " " + f2(quoteFor(c).buy) + " per " + c.sym : "n/a"), "Wallet: " + w];
      } else {
        subj = "Sell " + a + " " + c.sym;
        lines = ["Trade: Sell crypto", "Coin: " + c.name + " (" + c.sym + ")", "Network: " + c.net, "Amount: " + a + " " + c.sym, "Rate shown: " + (quoteFor(c) ? fiat() + " " + f2(quoteFor(c).sell) + " per " + c.sym : "n/a"), "Payout: " + $("#payout").value];
      }
    }
    var body = "Hi Uptrade,\n\nI'd like a quote.\n\n" + lines.join("\n") + "\n\nName: " + who + "\nContact: " + reach + "\n";
    var any = false, alt = $("#alt");
    if (CFG.contactEmail) {
      any = true;
      window.location.href = "mailto:" + CFG.contactEmail + "?subject=" + encodeURIComponent(subj) + "&body=" + encodeURIComponent(body);
      say("Opening your email app. Just press send and we'll reply with your quote.", true);
    }
    if (CFG.whatsapp) {
      any = true;
      var a2 = document.createElement("a"); a2.className = "btn btn-o"; a2.target = "_blank"; a2.rel = "noopener";
      a2.href = "https://wa.me/" + String(CFG.whatsapp).replace(/\D/g, "") + "?text=" + encodeURIComponent(body);
      a2.textContent = "Send on WhatsApp instead"; alt.appendChild(a2);
    }
    if (!any) say("Demo mode: add your contact email (and optionally WhatsApp) in config.js to receive requests.", true);
  });
  setMode("buy");
})();
