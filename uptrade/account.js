/* Uptrade — Verify for conversion page. Talks to the Worker's /kyc/* routes (see
   worker/README.md's "KYC and convert-before-send" section). No login system: the account key is
   a bearer credential stored in this browser's localStorage, exactly like the worker expects.
   Once verified, the key is pasted back into the buy page's "Convert to…" box — this page doesn't
   hold a balance or place orders itself. */
(function () {
  "use strict";
  var CFG = window.UPTRADE || {};
  var $ = function (s) { return document.querySelector(s); };
  var KEY_STORE = "uptrade_account_key", EMAIL_STORE = "uptrade_account_email";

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

  $("#switch-key").addEventListener("click", function () { setKey(""); setKycUi("start"); renderKeyCard(); });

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
    else if (ui === "start") { sub.textContent = "A one-time ID check from our payment partner keeps conversions safe. It takes a couple of minutes."; }
    else if (ui === "pending") {
      badge.className = "badge b-pending"; $("#kyc-badge-t").textContent = status === "in_review" ? "In review" : "Pending";
      sub.textContent = "Finish the ID check, then come back here and tap “I've finished.”";
    } else if (ui === "approved") {
      badge.className = "badge b-approved"; $("#kyc-badge-t").textContent = "Verified";
      sub.textContent = "You're verified. Copy your account key below into the buy page's “Convert to…” box.";
    } else if (ui === "declined") {
      badge.className = "badge b-declined"; $("#kyc-badge-t").textContent = "Declined";
      sub.textContent = "Verification didn't go through this time. You can try again.";
    }
  }

  function refreshKyc() {
    var key = getKey();
    if (!key) { setKycUi("start"); return; }
    setKycUi("checking");
    api("GET", "/kyc/" + encodeURIComponent(key))
      .then(function (j) {
        if (j.status === "approved") setKycUi("approved");
        else if (j.status === "declined") setKycUi("declined");
        else { setKycUi("pending", j.status); if (j.redirectUrl) $("#kyc-redirect").href = j.redirectUrl; }
      })
      .catch(function () {
        // No session recorded yet for this key (e.g. a pasted key that never started KYC) — let them start one.
        setKycUi("start");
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
        if (j.status === "approved") setKycUi("approved");
        else { setKycUi("pending", j.status); if (j.redirectUrl) $("#kyc-redirect").href = j.redirectUrl; }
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
    var btn = e.currentTarget, key = getKey();
    if (!key) return;
    setBtnLoading(btn, true);
    api("GET", "/kyc/" + encodeURIComponent(key))
      .then(function (j) {
        if (j.status === "approved") { setKycUi("approved"); setMsg($("#kyc-msg"), ""); }
        else if (j.status === "declined") setKycUi("declined");
        else { setKycUi("pending", j.status); setMsg($("#kyc-msg"), "Still " + (j.status === "in_review" ? "in review" : "pending") + " — check back in a bit."); }
      })
      .catch(function (e) { setMsg($("#kyc-msg"), e.message); })
      .then(function () { setBtnLoading(btn, false); });
  });

  /* ── boot ── */
  $("#start-email").value = getEmail();
  renderKeyCard();
  refreshKyc();
})();
