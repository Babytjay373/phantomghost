/* Uptrade — homepage account widget: nav Log in / Get started, the sign-up+log-in modal, and the
   Account section's signed-out/signed-in states. Real functionality only — no fake OAuth, no
   fabricated order history. Talks to the same /kyc/start and /balance routes as account.js, and
   shares its exact localStorage keys so a key created or pasted here is already "logged in" on
   account.html too, with no extra step. */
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
  function setEmail(e) { try { if (e) localStorage.setItem(EMAIL_STORE, e); else localStorage.removeItem(EMAIL_STORE); } catch (ex) {} }

  function api(method, path, body, authed) {
    if (!apiBase()) return Promise.reject(new Error("Not connected to the order service yet."));
    var headers = body ? { "Content-Type": "application/json" } : {};
    if (authed) headers.Authorization = "Bearer " + getKey();
    return fetch(apiBase() + path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) {
        return r.json().catch(function () { return null; }).then(function (j) {
          if (!r.ok) throw new Error((j && j.error) || "Something went wrong (" + r.status + ").");
          return j;
        });
      });
  }

  function setBtnLoading(btn, on) { btn.classList.toggle("loading", !!on); btn.disabled = !!on; }
  function setMsg(el, text, cls) { if (!el) return; el.textContent = text || ""; el.className = "msg" + (cls ? " " + cls : ""); }

  /* ── modal ── */
  var modal = $("#acct-modal"), mTitle = $("#acct-modal-title"), mSub = $("#acct-modal-sub");
  var tabSignup = $("#mtab-signup"), tabLogin = $("#mtab-login");
  var formSignup = $("#mform-signup"), formLogin = $("#mform-login"), reveal = $("#mkey-reveal");

  function showTab(signup) {
    reveal.hidden = true;
    tabSignup.setAttribute("aria-selected", String(signup));
    tabLogin.setAttribute("aria-selected", String(!signup));
    formSignup.hidden = !signup; formLogin.hidden = signup;
    mTitle.textContent = signup ? "Create your free account" : "Log in to Uptrade";
    mSub.textContent = signup ? "Takes a few seconds. No password to remember." : "Paste the account key you saved when you signed up.";
  }
  function openModal(signup) { showTab(signup); modal.hidden = false; }
  function closeModal() { modal.hidden = true; if (getKey()) renderSignedIn(); }
  tabSignup.addEventListener("click", function () { showTab(true); });
  tabLogin.addEventListener("click", function () { showTab(false); });
  $("#acct-modal-close").addEventListener("click", closeModal);
  modal.addEventListener("click", function (e) { if (e.target === modal) closeModal(); });
  $("#nav-login").addEventListener("click", function () { openModal(false); });
  $("#nav-signup").addEventListener("click", function () { openModal(true); });
  $("#acct-cta-signup").addEventListener("click", function () { openModal(true); });
  $("#acct-cta-login").addEventListener("click", function (e) { e.preventDefault(); openModal(false); });

  formSignup.addEventListener("submit", function (e) {
    e.preventDefault();
    var btn = $("#signup-go"), email = $("#signup-email").value.trim();
    setMsg($("#signup-msg"), "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setMsg($("#signup-msg"), "Enter a valid email address.");
    setBtnLoading(btn, true);
    api("POST", "/kyc/start", { email: email })
      .then(function (j) {
        setKey(j.accountKey); setEmail(email);
        formSignup.hidden = true;
        reveal.hidden = false;
        $("#mkey-value").textContent = j.accountKey;
      })
      .catch(function (e) { setMsg($("#signup-msg"), e.message); })
      .then(function () { setBtnLoading(btn, false); });
  });

  $("#mkey-copy").addEventListener("click", function () {
    var btn = this;
    (navigator.clipboard ? navigator.clipboard.writeText(getKey()) : Promise.reject())
      .then(function () { btn.textContent = "Copied"; setTimeout(function () { btn.textContent = "Copy"; }, 1500); })
      .catch(function () { btn.textContent = "Select it manually"; });
  });
  $("#mkey-continue").addEventListener("click", closeModal);

  formLogin.addEventListener("submit", function (e) {
    e.preventDefault();
    var btn = $("#login-go"), key = $("#login-key").value.trim();
    setMsg($("#login-msg"), "");
    if (!key) return setMsg($("#login-msg"), "Paste your account key first.");
    setBtnLoading(btn, true);
    setKey(key);
    api("GET", "/balance", undefined, true)
      .then(closeModal)
      .catch(function (e) { setMsg($("#login-msg"), e.message); })
      .then(function () { setBtnLoading(btn, false); });
  });

  /* ── account section + nav state ── */
  function initials(email) {
    var s = (email || getKey() || "U").trim();
    return s.charAt(0).toUpperCase();
  }
  function fmtAmt(n, coin) {
    var dp = coin === "btc" ? 8 : 6;
    return Number(n).toLocaleString("en-US", { maximumFractionDigits: dp });
  }
  var KYC_LABEL = { approved: "Verified", pending: "Verification pending", in_review: "In review", declined: "Verification declined", none: "Not verified" };

  function loadBalance() {
    $("#acct-bal-usdt").textContent = "…"; $("#acct-bal-btc").textContent = "…";
    api("GET", "/balance", undefined, true)
      .then(function (j) {
        $("#acct-bal-usdt").textContent = fmtAmt(j.usdt || 0, "usdt") + " USDT";
        $("#acct-bal-btc").textContent = fmtAmt(j.btc || 0, "btc") + " BTC";
        var k = j.kycStatus || "none";
        $("#acct-kyc-badge").textContent = KYC_LABEL[k] || "Not verified";
        $("#acct-kyc-badge").className = "kyc-pill kyc-" + k;
      })
      .catch(function () { $("#acct-bal-usdt").textContent = "—"; $("#acct-bal-btc").textContent = "—"; });
  }

  function renderSignedIn() {
    var email = getEmail();
    $("#nav-signed-out").hidden = true;
    $("#nav-signed-in").hidden = false;
    $("#nav-avatar").textContent = initials(email);
    $("#acct-signed-out").hidden = true;
    $("#acct-signed-in").hidden = false;
    $("#acct-avatar").textContent = initials(email);
    $("#acct-email").textContent = email || "Signed in with an account key";
    loadBalance();
  }
  function renderSignedOut() {
    $("#nav-signed-out").hidden = false;
    $("#nav-signed-in").hidden = true;
    $("#acct-signed-out").hidden = false;
    $("#acct-signed-in").hidden = true;
  }
  $("#acct-signout").addEventListener("click", function () {
    setKey(""); setEmail("");
    renderSignedOut();
  });
  $("#nav-avatar-btn").addEventListener("click", function () {
    document.getElementById("account").scrollIntoView({ behavior: "smooth" });
  });
  $("#acct-bal-refresh").addEventListener("click", loadBalance);

  /* ── boot ── */
  if (getKey()) renderSignedIn(); else renderSignedOut();
})();
