/* Uptrade — buy-only front end. No backend: requests open the visitor's email or WhatsApp, pre-filled.
   The displayed rate comes from CFG.ratesUrl (see worker/README.md) and already includes your margin. */
(function () {
  "use strict";
  var CFG = window.UPTRADE || {};
  var MIN = CFG.minUsd || 3, MAX = CFG.maxUsd || 500;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  // net: a short coin/network name safe to drop into a sentence ("a valid ___ address", "the ___
  // network"). netNote: a longer caveat shown only in the coin picker's own label — USDT's real
  // settlement network isn't confirmed until after payment (see worker/README.md), so the picker
  // says that; it must never be reused inside a grammar-sensitive sentence like net is.
  var COINS = [
    { k: "usdt", sym: "USDT", name: "Tether", net: "USDT", netNote: "network confirmed after payment", re: /^(0x[a-fA-F0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/ },
    { k: "btc", sym: "BTC", name: "Bitcoin", net: "Bitcoin", netNote: "Bitcoin", re: /^(bc1[a-z0-9]{25,60}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/ }
  ];
  var rates = null, fetchedAt = 0;

  var coinSel = $("#coin");
  COINS.forEach(function (c, i) { var o = document.createElement("option"); o.value = i; o.textContent = c.name + " (" + c.sym + ") — " + c.netNote; coinSel.appendChild(o); });
  $("#y").textContent = new Date().getFullYear();
  $("#amt").min = MIN; $("#amt").max = MAX; $("#amt").placeholder = String(MIN);
  $("#amt-range").textContent = "Between $" + MIN + " and $" + MAX + ".";

  /* destination: send to an external wallet, or keep in a custodial Uptrade balance instead.
     convert-before-send/keep: the only other coin there is, since Uptrade sells just USDT/BTC. */
  function otherCoin(c) { return COINS[c === COINS[0] ? 1 : 0]; }
  function keepOn() { return $("#dest-keep").checked; }
  function convertOn() { return $("#convert-toggle").checked; }
  function targetCoin() { var c = COINS[+coinSel.value]; return convertOn() ? otherCoin(c) : c; }
  function renderConvertLabel() { $("#convert-target-label").textContent = otherCoin(COINS[+coinSel.value]).sym; }
  function renderDestFields() {
    $("#wallet-fields").hidden = keepOn();
    // Converting is instant when kept (pure bookkeeping, no Morapay buy) vs. sourced at send time
    // when sent to a wallet — see worker/README.md.
    $("#convert-when-label").textContent = keepOn() ? "instantly" : "before sending";
    $("#account-key-fields").hidden = !(keepOn() || convertOn());
    $("#account-key-hint").innerHTML = (keepOn()
      ? "Keeping coins in your Uptrade balance needs a quick one-time ID check. "
      : "Converting needs a quick one-time ID check. ")
      + '<a href="account.html" target="_blank" rel="noopener">Verify and get your account key</a>, then paste it here.';
  }
  renderConvertLabel(); renderDestFields();
  $$('input[name="dest"]').forEach(function (r) { r.addEventListener("change", function () { renderDestFields(); validateWallet(true); }); });
  $("#convert-toggle").addEventListener("change", function () {
    renderDestFields();
    $("#est-label").textContent = convertOn() ? "You receive (estimate, after converting)" : "You receive (estimate)";
    estimate(); validateWallet(true);
  });
  $("#account-key").addEventListener("input", function () { $("#account-key-h").textContent = ""; });

  var nav = $("#nav"), menu = $("#menu");
  menu.addEventListener("click", function () { var o = nav.classList.toggle("open"); menu.setAttribute("aria-expanded", o); });
  $$("#links a").forEach(function (a) { a.addEventListener("click", function () { nav.classList.remove("open"); menu.setAttribute("aria-expanded", "false"); }); });

  /* live rates */
  function fiat() { return (rates && rates.fiat) || CFG.fiat || "GHS"; }
  function f2(n) { return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  /* the rate board: one recessed tile per character; changed characters flip on refresh */
  var lastShown = {};
  function tilesHtml(key, text) {
    var prev = lastShown[key] || "", out = "";
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i), sep = /[.,]/.test(ch);
      var changed = prev && (prev.length !== text.length || prev.charAt(i) !== ch);
      out += '<span class="d' + (sep ? " sep" : "") + (changed && !sep ? " flip" : "") + '" style="animation-delay:' + (i * 35) + 'ms">' + ch + "</span>";
    }
    lastShown[key] = text;
    return '<span class="tiles' + (text.length > 8 ? " long" : "") + '" aria-label="' + fiat() + " " + text + '">' + out + "</span>";
  }
  function emptyTile(label) { return '<span class="tiles muted" title="' + label + '"><span class="d" aria-hidden="true">—</span><span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">' + label + "</span></span>"; }
  function sellRate(q) {
    if (!q || !isFinite(q.ref) || !rates || !isFinite(rates.marginPct)) return null;
    // Mirrors sell.js: the payout is priced off the reference rate minus the margin. USDT only.
    return q.ref * (1 - rates.marginPct / 100);
  }
  function renderTicker() {
    var list = $("#rate-list"), sub = $("#rate-sub");
    if (!list) return;
    var rows = [{ k: "usdt", sym: "USDT", name: "Tether", sells: true }, { k: "btc", sym: "BTC", name: "Bitcoin", sells: false }], html = "";
    rows.forEach(function (r) {
      var q = rates && rates[r.k], s = r.sells ? sellRate(q) : null;
      html += '<tr><th scope="row"><div class="coin"><span class="coin-ic ' + r.k + '" aria-hidden="true">' + (r.k === "usdt" ? "T" : "B") + "</span><div>" + r.sym + "<small>" + r.name + "</small></div></div></th>" +
        "<td>" + (q && isFinite(q.buy) ? tilesHtml(r.k + "b", f2(q.buy)) : emptyTile(rates ? "Quote on request" : "Unavailable")) + "</td>" +
        "<td>" + (s ? tilesHtml(r.k + "s", f2(s)) : emptyTile(r.sells ? "Unavailable" : "Not offered")) + "</td></tr>";
    });
    list.innerHTML = html;
    if (sub) renderBoardTime();
  }
  function renderBoardTime() {
    var sub = $("#rate-sub");
    if (!sub) return;
    if (!rates) {
      sub.className = "board-time stale";
      sub.innerHTML = "<i></i>" + (CFG.ratesUrl ? "Live rate unavailable right now" : "Live rates aren't connected yet");
      return;
    }
    var age = Math.max(0, Math.round((Date.now() - fetchedAt) / 1000));
    sub.className = "board-time";
    sub.innerHTML = "<i></i>Live · updated " + (age < 5 ? "just now" : age < 60 ? age + "s ago" : Math.round(age / 60) + " min ago");
  }
  setInterval(renderBoardTime, 5000);
  function loadRates() {
    if (!CFG.ratesUrl) { renderTicker(); estimate(); return; }
    fetch(CFG.ratesUrl)
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (d) { if (d.error) throw 0; rates = d; fetchedAt = Date.now(); renderTicker(); estimate(); })
      .catch(function () { rates = null; renderTicker(); estimate(); });
  }
  renderTicker(); loadRates(); setInterval(loadRates, 30000);
  setInterval(function () { if (rates) estimate(); }, 5000);

  /* amount + estimate */
  function num(v) { var n = parseFloat(String(v).replace(/,/g, "")); return isFinite(n) ? n : NaN; }
  function checkAmount() {
    var a = num($("#amt").value), h = $("#amt-h");
    if (!$("#amt").value.trim()) { h.className = "hint"; h.textContent = ""; return null; }
    if (!isFinite(a) || a < MIN || a > MAX) {
      h.className = "hint bad"; h.textContent = "Enter an amount between $" + MIN + " and $" + MAX + ".";
      return null;
    }
    h.className = "hint"; h.textContent = "";
    return a;
  }
  function estimate() {
    var c = COINS[+coinSel.value], q = rates && rates[c.k], a = checkAmount(), v = $("#est-v"), n = $("#est-n");
    if (!CFG.ratesUrl) { v.textContent = "—"; n.textContent = "Live rates aren't connected yet. Set ratesUrl in config.js."; return; }
    if (!q) { v.textContent = "—"; n.textContent = "Live rate unavailable right now. Request a quote and we'll reply directly."; return; }
    var age = Math.max(0, Math.round((Date.now() - fetchedAt) / 1000));
    var line = "Rate: 1 " + c.sym + " = " + fiat() + " " + f2(q.buy) + ". Updated " + age + "s ago. Final rate is confirmed in chat.";
    if (!a) { v.textContent = "—"; n.textContent = line; return; }
    var fiatPerUsd = rates.fiatPerUsd;                // USDT's own P2P rate doubles as the fiat-per-dollar rate
    if (!fiatPerUsd) { v.textContent = "Quoted in chat"; n.textContent = line; return; }
    var qty = (a * fiatPerUsd) / q.buy, tgt = c;
    if (convertOn()) {
      tgt = otherCoin(c);
      var tq = rates[tgt.k];
      // Converted amount, priced margin-free (both sides at the unmarked reference rate) — the
      // margin was already paid once, in the price locked for the bought coin.
      if (tq && isFinite(q.ref) && isFinite(tq.ref) && tq.ref > 0) qty = qty * (q.ref / tq.ref);
      else { v.textContent = "—"; n.textContent = "Can't estimate the converted amount right now."; return; }
    }
    v.textContent = qty.toLocaleString("en-US", { maximumFractionDigits: tgt.sym === "BTC" ? 8 : 6 }) + " " + tgt.sym;
    n.textContent = line;
  }
  coinSel.addEventListener("change", function () { renderConvertLabel(); estimate(); validateWallet(true); });
  $("#amt").addEventListener("input", estimate);

  /* wallet validation — against whichever coin is actually being sent; not applicable when keeping */
  function validateWallet(soft) {
    if (keepOn()) return true;
    var w = $("#wallet").value.trim(), h = $("#wallet-h"), c = targetCoin();
    if (!w) { h.className = "hint"; h.textContent = "Double-check the address and network. Crypto sent to a wrong address can't be recovered."; return !soft ? false : true; }
    var ok = c.re.test(w);
    h.className = "hint " + (ok ? "ok" : "bad");
    h.textContent = ok ? "Looks like a valid " + c.net + " address. Still double-check it." : "This doesn't look like a " + c.net + " address. Check the coin and network.";
    return ok;
  }
  $("#wallet").addEventListener("input", function () { validateWallet(true); });

  /* submit -> real order (if the backend's configured) or email / whatsapp as a fallback */
  function say(t, info) { var m = $("#msg"); m.textContent = t; m.className = "msg" + (info ? " info" : ""); }
  function apiBase() {
    if (CFG.apiBase) return CFG.apiBase.replace(/\/$/, "");
    return (CFG.ratesUrl || "").replace(/\/rates\/?$/, "");
  }
  function emailWhatsappFallback(c, a, w, who, reach, conv, keep) {
    var q = rates && rates[c.k];
    var subj = "Buy " + c.sym + ": $" + a;
    var lines = ["Trade: Buy crypto", "Coin: " + c.name + " (" + c.sym + ")",
      "Amount: $" + a + " USD", "Rate shown: " + (q ? fiat() + " " + f2(q.buy) + " per " + c.sym : "n/a")];
    if (keep) lines.push("Destination: Keep in my Uptrade balance" + (conv ? " (converted to " + conv.sym + ")" : ""));
    else if (conv) lines.push("Convert to: " + conv.sym + " before sending", "Wallet (" + conv.sym + "): " + w);
    else lines.push("Network: " + c.net, "Wallet: " + w);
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
  }
  $("#form").addEventListener("submit", function (e) {
    e.preventDefault();
    $("#alt").innerHTML = "";
    var who = $("#who").value.trim(), reach = $("#reach").value.trim();
    if (!who || !reach) return say("Add your name and how to reach you.");
    var c = COINS[+coinSel.value], a = checkAmount();
    if (!a) return say("Enter an amount between $" + MIN + " and $" + MAX + ".");
    var keep = keepOn(), conv = convertOn() ? otherCoin(c) : null;
    var w = "";
    if (!keep) {
      w = $("#wallet").value.trim();
      if (!w) return say("Paste your wallet address.");
      if (!validateWallet()) return say("Fix the wallet address first. It doesn't match the " + targetCoin().net + " network.");
    }
    var accountKey = (keep || conv) ? $("#account-key").value.trim() : "";
    if ((keep || conv) && !accountKey) {
      $("#account-key-h").className = "hint bad"; $("#account-key-h").textContent = "Verify first to get an account key.";
      return say("Add your account key" + (keep ? " to keep coins in Uptrade" : ", or turn off converting") + ".");
    }

    if (!apiBase()) return emailWhatsappFallback(c, a, w, who, reach, conv, keep);

    var go = $("#go"); go.disabled = true; go.textContent = "Setting up your order…";
    say("");
    fetch(apiBase() + "/order", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ coin: c.k, usd: a, wallet: w || undefined, contact: reach, keep: keep || undefined, convertTo: conv ? conv.k : undefined, accountKey: accountKey || undefined })
    })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) { go.disabled = false; go.textContent = "Request quote"; return say(res.body.error || "Could not create the order."); }
        window.location.href = "order.html#" + encodeURIComponent(res.body.id);
      })
      .catch(function () {
        go.disabled = false; go.textContent = "Request quote";
        say("Could not reach the order service. You can still request a quote directly:", true);
        emailWhatsappFallback(c, a, w, who, reach, conv, keep);
      });
  });

  /* markets table — live global reference prices via CoinGecko's public API (no key needed).
     These are reference prices only; the actual order rate always comes from CFG.ratesUrl above. */
  var MKT_IDS = [
    { id: "bitcoin", sym: "BTC", name: "Bitcoin", color: "#F7931A" },
    { id: "ethereum", sym: "ETH", name: "Ethereum", color: "#627EEA" },
    { id: "tether", sym: "USDT", name: "Tether", color: "#26A17B" },
    { id: "solana", sym: "SOL", name: "Solana", color: "#9945FF" },
    { id: "litecoin", sym: "LTC", name: "Litecoin", color: "#345D9D" }
  ];
  function loadMarkets() {
    var table = $("#mkt-table");
    if (!table) return;
    var ids = MKT_IDS.map(function (c) { return c.id; }).join(",");
    fetch("https://api.coingecko.com/api/v3/simple/price?ids=" + ids + "&vs_currencies=usd&include_24hr_change=true")
      .then(function (r) { if (!r.ok) throw 0; return r.json(); })
      .then(function (d) {
        var rows = '<div class="mkt-row hd"><span>Asset</span><span class="mkt-px">Price (USD)</span><span class="mkt-chg">24h</span></div>';
        MKT_IDS.forEach(function (c) {
          var q = d[c.id];
          if (!q) return;
          var chg = q.usd_24h_change, up = chg >= 0;
          rows += '<div class="mkt-row"><div class="mkt-name"><div class="mkt-ic" style="background:' + c.color + '">' + c.sym.slice(0, 2) + '</div><div><b>' + c.name + '</b><span>' + c.sym + '</span></div></div>' +
            '<span class="mkt-px num">$' + q.usd.toLocaleString("en-US", { maximumFractionDigits: q.usd < 10 ? 4 : 2 }) + '</span>' +
            '<span class="mkt-chg num ' + (up ? "up" : "down") + '">' + (up ? "+" : "\u2212") + Math.abs(chg).toFixed(2) + '%</span></div>';
        });
        table.innerHTML = rows;
      })
      .catch(function () {
        table.innerHTML = '<div class="mkt-row hd"><span>Asset</span><span class="mkt-px">Price (USD)</span><span class="mkt-chg">24h</span></div><div class="mkt-row"><span>Live prices unavailable right now</span><span></span><span></span></div>';
      });
  }
  loadMarkets();
  setInterval(loadMarkets, 30000);
})();
