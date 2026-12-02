/* Uptrade — Keep & convert page. Talks to the Worker's /kyc/*, /balance/* routes (see
   worker/README.md's "Custody, conversion and KYC" section). No login system: the account key is
   a bearer credential stored in this browser's localStorage, exactly like the worker expects. */
(function () {
  "use strict";
  var CFG = window.UPTRADE || {};
  var MIN = CFG.minUsd || 3, MAX = CFG.maxUsd || 500;
  var $ = function (s) { return document.querySelector(s); };
  var KEY_STORE = "uptrade_account_key", EMAIL_STORE = "uptrade_account_email";

  var WALLET_RE = {
    usdt: /^(0x[a-fA-F0-9]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/,
    btc: /^(bc1[a-z0-9]{25,60}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/
  };
  var COIN_LABEL = { usdt: "USDT", btc: "BTC" };

  function apiBase() {
    if (CFG.apiBase) return CFG.apiBase.replace(/\/$/, "");
    return (CFG.ratesUrl || "").replace(/\/rates\/?$/, "");
  }

  function getKey() { try { return localStorage.getItem(KEY_STORE) || ""; } catch (e) { return ""; } }
  function setKey(k) { try { if (k) localStorage.setItem(KEY_STORE, k); else localStorage.removeItem(KEY_STORE); } catch (e) {} }
  function getEmail() { try { return localStorage.getItem(EMAIL_STORE) || ""; } catch (e) { return ""; } }
  function setEmail(e) { try { if (e) localStorage.setItem(EMAIL_STORE, e); } catch (ex) {} }

  function setBtnLoading(btn, on) { btn.classList.toggle("loading", !!on); btn.disabled = !!on; }
  function setMsg(el, text, cls) { el.textContent = text || ""; el.className = "msg" + (cls ? " " + cls : ""); }

  function api(method, path, body) {
    if (!apiBase()) return Promise.reject(new Error("This page isn't connected to the order service yet (set apiBase or ratesUrl in config.js)."));
    return fetch(apiBase() + path, {
      method: method,
      headers: body ? { "Content-Type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (j) {
        if (!r.ok) throw new Error((j && j.error) || "Something went wrong (" + r.status + ").");
        return j;
      });
    });
  }

  /* ── account key management ── */
  function renderKeyCard() {
    var key = getKey();
    $("#key-card").hidden = !key;
    $("#paste-card").hidden = !!key;
    if (key) $("#key-value").textContent = key;
  }

  $("#paste-go").addEventListener("click", function () {
    var v = $("#paste-key").value.trim();
    if (!v) return setMsg($("#paste-msg"), "Paste your account key first.");
    setMsg($("#paste-msg"), "");
    setKey(v);
    renderKeyCard();
    refreshKyc();
  });

  $("#key-copy").addEventListener("click", function () {
    var key = getKey(), btn = $("#key-copy");
    (navigator.clipboard ? navigator.clipboard.writeText(key) : Promise.reject())
      .then(function () { btn.textContent = "Copied"; setTimeout(function () { btn.textContent = "Copy"; }, 1500); })
      .catch(function () { btn.textContent = "Select it manually"; });
  });

  $("#switch-key").addEventListener("click", function () {
    setKey(""); setKycUi("start"); renderKeyCard(); hideWallet();
  });

  /* ── KYC ── */
  // ui: "start" | "checking" | "pending" | "approved" | "declined"
  function setKycUi(ui, status) {
    var badge = $("#kyc-badge"), startBox = $("#kyc-start"), redirect = $("#kyc-redirect"),
      refresh = $("#kyc-refresh"), retry = $("#kyc-retry"), sub = $("#kyc-sub");
    badge.hidden = ui === "start" || ui === "checking";
    startBox.hidden = !(ui === "start");
    redirect.hidden = !(ui === "pending");
    refresh.hidden = !(ui === "pending");
    retry.hidden = !(ui === "declined");

    if (ui === "checking") { sub.textContent = "Checking your verification status…"; }
    else if (ui === "start") { sub.textContent = "A one-time ID check from our payment partner keeps balances safe. It takes a couple of minutes."; }
    else if (ui === "pending") {
      badge.className = "badge b-pending"; $("#kyc-badge-t").textContent = status === "in_review" ? "In review" : "Pending";
      sub.textContent = "Finish the ID check, then come back here and tap “I've finished.”";
    } else if (ui === "approved") {
      badge.className = "badge b-approved"; $("#kyc-badge-t").textContent = "Verified";
      sub.textContent = "You're verified. Buy & keep, convert and withdraw are open below.";
    } else if (ui === "declined") {
      badge.className = "badge b-declined"; $("#kyc-badge-t").textContent = "Declined";
      sub.textContent = "Verification didn't go through this time. You can try again.";
    }
  }

  function showWallet() {
    $("#buy-card").hidden = false; $("#balance-card").hidden = false; $("#convert-card").hidden = false; $("#withdraw-card").hidden = false;
    loadBalance();
  }
  function hideWallet() {
    $("#buy-card").hidden = true; $("#balance-card").hidden = true; $("#convert-card").hidden = true; $("#withdraw-card").hidden = true;
  }

  function refreshKyc() {
    var key = getKey();
    if (!key) { setKycUi("start"); hideWallet(); return; }
    setKycUi("checking");
    api("GET", "/kyc/" + encodeURIComponent(key))
      .then(function (j) {
        if (j.status === "approved") { setKycUi("approved"); showWallet(); }
        else if (j.status === "declined") { setKycUi("declined"); hideWallet(); }
        else { setKycUi("pending", j.status); if (j.redirectUrl) $("#kyc-redirect").href = j.redirectUrl; hideWallet(); }
      })
      .catch(function () {
        // No session recorded yet for this key (e.g. a pasted key that never started KYC) — let them start one.
        setKycUi("start"); hideWallet();
      });
  }

  function startKyc(btn) {
    var email = $("#start-email").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setMsg($("#kyc-msg"), "Enter a valid email address.");
    setMsg($("#kyc-msg"), "");
    setBtnLoading(btn, true);
    api("POST", "/kyc/start", { email: email, accountKey: getKey() || undefined })
      .then(function (j) {
        setKey(j.accountKey); setEmail(email); renderKeyCard();
        if (j.status === "approved") { setKycUi("approved"); showWallet(); }
        else { setKycUi("pending", j.status); if (j.redirectUrl) $("#kyc-redirect").href = j.redirectUrl; hideWallet(); }
      })
      .catch(function (e) { setMsg($("#kyc-msg"), e.message); })
      .then(function () { setBtnLoading(btn, false); });
  }
  $("#start-go").addEventListener("click", function () { startKyc(this); });
  $("#kyc-retry").addEventListener("click", function () {
    $("#start-email").value = getEmail();
    setKycUi("start");
  });
  $("#kyc-refresh").addEventListener("click", function (e) {
    var btn = e.currentTarget;
    setBtnLoading(btn, true);
    refreshKycPromise().then(function () { setBtnLoading(btn, false); });
  });
  function refreshKycPromise() {
    var key = getKey();
    if (!key) return Promise.resolve();
    return api("GET", "/kyc/" + encodeURIComponent(key))
      .then(function (j) {
        if (j.status === "approved") { setKycUi("approved"); setMsg($("#kyc-msg"), ""); showWallet(); }
        else if (j.status === "declined") { setKycUi("declined"); hideWallet(); }
        else { setKycUi("pending", j.status); setMsg($("#kyc-msg"), "Still " + (j.status === "in_review" ? "in review" : "pending") + " — check back in a bit."); }
      })
      .catch(function (e) { setMsg($("#kyc-msg"), e.message); });
  }

  /* ── balance ── */
  var balance = { usdt: 0, btc: 0 };
  function fmtAmt(n, coin) {
    var dp = coin === "btc" ? 8 : 6;
    return Number(n).toLocaleString("en-US", { maximumFractionDigits: dp });
  }
  function loadBalance() {
    var key = getKey(); if (!key) return;
    $("#bal-usdt").className = "shimmer"; $("#bal-usdt").textContent = "";
    $("#bal-btc").className = "shimmer"; $("#bal-btc").textContent = "";
    api("GET", "/balance/" + encodeURIComponent(key))
      .then(function (j) {
        balance.usdt = Number(j.usdt) || 0; balance.btc = Number(j.btc) || 0;
        $("#bal-usdt").className = "num"; $("#bal-usdt").innerHTML = "<span>" + fmtAmt(balance.usdt, "usdt") + "</span>";
        $("#bal-btc").className = "num"; $("#bal-btc").innerHTML = "<span>" + fmtAmt(balance.btc, "btc") + "</span>";
      })
      .catch(function () {
        $("#bal-usdt").className = ""; $("#bal-usdt").textContent = "—";
        $("#bal-btc").className = ""; $("#bal-btc").textContent = "—";
      });
  }
  $("#bal-refresh").addEventListener("click", loadBalance);

  /* ── buy & keep ── */
  $("#buy-amt").placeholder = String(MIN);
  $("#buy-hint").textContent = "Between $" + MIN + " and $" + MAX + ".";
  $("#buy-go").addEventListener("click", function () {
    var btn = this, coin = $("#buy-coin").value, amt = parseFloat($("#buy-amt").value), email = getEmail();
    setMsg($("#buy-msg"), "");
    if (!isFinite(amt) || amt < MIN || amt > MAX) return setMsg($("#buy-msg"), "Enter an amount between $" + MIN + " and $" + MAX + ".");
    if (!email) return setMsg($("#buy-msg"), "We need the email you verified with — refresh the page and it'll be remembered, or verify again.");
    setBtnLoading(btn, true);
    api("POST", "/order", { coin: coin, usd: amt, keep: true, accountKey: getKey(), contact: email })
      .then(function (j) { window.location.href = "order.html#" + encodeURIComponent(j.id); })
      .catch(function (e) { setMsg($("#buy-msg"), e.message); setBtnLoading(btn, false); });
  });

  /* ── convert ── */
  var convFrom = "usdt", convTo = "btc";
  function renderConv() { $("#conv-from").textContent = COIN_LABEL[convFrom]; $("#conv-to").textContent = COIN_LABEL[convTo]; }
  $("#conv-swap").addEventListener("click", function () { var t = convFrom; convFrom = convTo; convTo = t; renderConv(); });
  $("#conv-max").addEventListener("click", function () { $("#conv-amt").value = balance[convFrom] || 0; });
  $("#conv-go").addEventListener("click", function () {
    var btn = this, amount = parseFloat($("#conv-amt").value);
    setMsg($("#conv-msg"), "");
    if (!isFinite(amount) || amount <= 0) return setMsg($("#conv-msg"), "Enter an amount to convert.");
    setBtnLoading(btn, true);
    api("POST", "/balance/" + encodeURIComponent(getKey()) + "/convert", { fromCoin: convFrom, toCoin: convTo, amount: amount })
      .then(function (j) {
        balance.usdt = Number(j.usdt) || 0; balance.btc = Number(j.btc) || 0;
        setMsg($("#conv-msg"), "Converted. You now have " + fmtAmt(balance[convTo], convTo) + " " + COIN_LABEL[convTo] + ".", "ok");
        $("#conv-amt").value = "";
        loadBalance();
      })
      .catch(function (e) { setMsg($("#conv-msg"), e.message); })
      .then(function () { setBtnLoading(btn, false); });
  });
  renderConv();

  /* ── withdraw ── */
  $("#wd-coin").addEventListener("change", validateWdWallet);
  $("#wd-wallet").addEventListener("input", validateWdWallet);
  function validateWdWallet() {
    var w = $("#wd-wallet").value.trim(), coin = $("#wd-coin").value, h = $("#wd-hint");
    if (!w) { h.className = "hint"; h.textContent = "Double-check the address and network. Crypto sent to a wrong address can't be recovered."; return true; }
    var ok = WALLET_RE[coin].test(w);
    h.className = "hint " + (ok ? "ok" : "bad");
    h.textContent = ok ? "Looks like a valid " + COIN_LABEL[coin] + " address. Still double-check it." : "This doesn't look like a " + COIN_LABEL[coin] + " address.";
    return ok;
  }
  $("#wd-max").addEventListener("click", function () { $("#wd-qty").value = balance[$("#wd-coin").value] || 0; });
  $("#wd-go").addEventListener("click", function () {
    var btn = this, coin = $("#wd-coin").value, qty = parseFloat($("#wd-qty").value), wallet = $("#wd-wallet").value.trim();
    setMsg($("#wd-msg"), ""); $("#wd-success").hidden = true;
    if (!isFinite(qty) || qty <= 0) return setMsg($("#wd-msg"), "Enter an amount to withdraw.");
    if (!wallet || !WALLET_RE[coin].test(wallet)) return setMsg($("#wd-msg"), "Enter a valid " + COIN_LABEL[coin] + " address.");
    setBtnLoading(btn, true);
    api("POST", "/balance/" + encodeURIComponent(getKey()) + "/withdraw", { coin: coin, qty: qty, wallet: wallet })
      .then(function (j) {
        $("#wd-success").hidden = false;
        $("#wd-success").innerHTML = "<b>Sent.</b> " + fmtAmt(qty, coin) + " " + COIN_LABEL[coin] + " is on its way to " + wallet + (j.txid ? "<br>Morapay reference: " + j.txid : "");
        $("#wd-qty").value = ""; $("#wd-wallet").value = "";
        loadBalance();
      })
      .catch(function (e) { setMsg($("#wd-msg"), e.message); })
      .then(function () { setBtnLoading(btn, false); });
  });

  /* ── boot ── */
  $("#start-email").value = getEmail();
  renderKeyCard();
  refreshKyc();
})();
