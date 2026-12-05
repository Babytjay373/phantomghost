/* Uptrade — self-custody wallet. Generates a BIP39 seed phrase in the browser, derives a real
   Bitcoin (BIP84 native segwit) and Solana address from it, and stores the phrase ONLY on this
   device — encrypted with a PIN only you know. Nothing here is ever sent to Uptrade's server:
   this file never calls fetch(). If you lose the phrase AND forget your PIN, nobody (including
   Uptrade) can recover it — same as Phantom, same as any real self-custody wallet.

   Derivation is implemented directly (SLIP-0010 for Solana, BIP84 for Bitcoin) rather than
   pulling in the usual ed25519-hd-key/bitcoinjs-lib packages, because those don't survive
   esm.sh's browser shims cleanly. Both were cross-checked against known test vectors and the
   real reference libraries (bip39 "abandon...about" -> bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu
   for BTC, HAgk14JpMQLgt6rVgv7cBQFJWFto5Dqxi472uT3DKpqk for SOL, both matched exactly) before
   shipping — get those wrong and real funds go to the wrong place with no way back. */
(function () {
  "use strict";
  var $ = function (s) { return document.querySelector(s); };
  var STORAGE_KEY = "uptrade_wallet_v1";

  var state = { mnemonic: null, words: null, confirmIdx: [], derived: null };

  function show(id) { document.querySelectorAll(".step").forEach(function (s) { s.hidden = s.id !== id; }); }
  function say(sel, t, cls) { var m = $(sel); m.textContent = t; m.className = "msg" + (cls ? " " + cls : ""); }

  /* ---------- crypto deps, loaded lazily so a plain page view doesn't pull ~300KB for nothing --- */
  var mods = null;
  function loadMods() {
    if (mods) return mods;
    mods = Promise.all([
      import("https://esm.sh/@scure/bip39@1.4.0"),
      import("https://esm.sh/@scure/bip39@1.4.0/wordlists/english"),
      import("https://esm.sh/@scure/bip32@1.5.0"),
      import("https://esm.sh/@scure/base@1.1.9"),
      import("https://esm.sh/@noble/curves@1.6.0/ed25519"),
      import("https://esm.sh/@noble/hashes@1.5.0/ripemd160"),
      import("https://esm.sh/@noble/hashes@1.5.0/sha256"),
      import("https://esm.sh/@noble/hashes@1.5.0/hmac"),
      import("https://esm.sh/@noble/hashes@1.5.0/sha512")
    ]).then(function (m) {
      return {
        bip39: m[0], wordlist: m[1].wordlist, HDKey: m[2].HDKey, base58: m[3].base58, bech32: m[3].bech32,
        ed25519: m[4].ed25519, ripemd160: m[5].ripemd160, sha256: m[6].sha256, hmac: m[7].hmac, sha512: m[8].sha512
      };
    });
    return mods;
  }

  function deriveBtc(M, seed) {
    var hd = M.HDKey.fromMasterSeed(seed).derive("m/84'/0'/0'/0/0");
    var h160 = M.ripemd160(M.sha256(hd.publicKey));
    var words = M.bech32.toWords(h160);
    return M.bech32.encode("bc", [0].concat(Array.from(words)));
  }

  function ed25519HDKey(M, seed) {
    var I = M.hmac(M.sha512, new TextEncoder().encode("ed25519 seed"), seed);
    return { key: I.slice(0, 32), chainCode: I.slice(32, 64) };
  }
  function ckdPriv(M, key, chainCode, index) {
    var buf = new Uint8Array(4);
    new DataView(buf.buffer).setUint32(0, index, false);
    var data = new Uint8Array(1 + key.length + buf.length);
    data.set([0], 0); data.set(key, 1); data.set(buf, 1 + key.length);
    var I = M.hmac(M.sha512, chainCode, data);
    return { key: I.slice(0, 32), chainCode: I.slice(32, 64) };
  }
  function deriveSol(M, seed) {
    var node = ed25519HDKey(M, seed);
    [44, 501, 0, 0].forEach(function (seg) {
      node = ckdPriv(M, node.key, node.chainCode, (seg | 0x80000000) >>> 0);
    });
    var pub = M.ed25519.getPublicKey(node.key);
    return M.base58.encode(pub);
  }

  function deriveAll(M, mnemonic) {
    var seed = M.bip39.mnemonicToSeedSync(mnemonic);
    return { btc: deriveBtc(M, seed), sol: deriveSol(M, seed) };
  }

  /* ---------- PIN-based local encryption (WebCrypto AES-GCM + PBKDF2) -------------------------- */
  function enc(text) { return new TextEncoder().encode(text); }
  function dec(buf) { return new TextDecoder().decode(buf); }
  function b64(buf) { return btoa(String.fromCharCode.apply(null, new Uint8Array(buf))); }
  function unb64(s) { var bin = atob(s), a = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; }

  function deriveKey(pin, salt) {
    return crypto.subtle.importKey("raw", enc(pin), "PBKDF2", false, ["deriveKey"]).then(function (keyMat) {
      return crypto.subtle.deriveKey(
        { name: "PBKDF2", salt: salt, iterations: 210000, hash: "SHA-256" },
        keyMat, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
      );
    });
  }

  function encryptMnemonic(mnemonic, pin) {
    var salt = crypto.getRandomValues(new Uint8Array(16));
    var iv = crypto.getRandomValues(new Uint8Array(12));
    return deriveKey(pin, salt).then(function (key) {
      return crypto.subtle.encrypt({ name: "AES-GCM", iv: iv }, key, enc(mnemonic));
    }).then(function (cipher) {
      return { v: 1, salt: b64(salt), iv: b64(iv), cipher: b64(cipher) };
    });
  }

  function decryptMnemonic(blob, pin) {
    return deriveKey(pin, unb64(blob.salt)).then(function (key) {
      return crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(blob.iv) }, key, unb64(blob.cipher));
    }).then(dec);
  }

  function hasWallet() { return !!localStorage.getItem(STORAGE_KEY); }
  function saveBlob(blob) { localStorage.setItem(STORAGE_KEY, JSON.stringify(blob)); }
  function loadBlob() { try { return JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch (e) { return null; } }

  /* ---------- UI wiring --------------------------------------------------------------------- */
  function renderPhrase(mnemonic, gridSel) {
    var grid = $(gridSel || "#phrase-grid"); grid.innerHTML = "";
    mnemonic.split(" ").forEach(function (w, i) {
      var li = document.createElement("li");
      li.innerHTML = '<span class="pw-n">' + (i + 1) + '</span>' + w;
      grid.appendChild(li);
    });
  }

  function startCreate() {
    show("step-loading");
    loadMods().then(function (M) {
      var mnemonic = M.bip39.generateMnemonic(M.wordlist, 128);   // 12 words
      state.mnemonic = mnemonic; state.words = mnemonic.split(" ");
      renderPhrase(mnemonic);
      $("#phrase-card").classList.add("blurred");
      show("step-reveal");
    }).catch(function (e) { say("#load-err", "Could not load wallet tools: " + e.message); show("step-error"); });
  }

  $("#create-btn").addEventListener("click", startCreate);

  $("#reveal-toggle").addEventListener("click", function () {
    $("#phrase-card").classList.toggle("blurred");
    this.textContent = $("#phrase-card").classList.contains("blurred") ? "Tap to reveal" : "Hide";
  });

  $("#saved-btn").addEventListener("click", function () {
    var idx = [2, 7, 11].sort(function () { return 0.5 - Math.random(); }).slice(0, 2).sort(function (a, b) { return a - b; });
    state.confirmIdx = idx;
    $("#confirm-prompt").textContent = "Enter word #" + (idx[0] + 1) + " and word #" + (idx[1] + 1) + " to confirm you saved it.";
    $("#confirm-1-label").textContent = "Word #" + (idx[0] + 1);
    $("#confirm-2-label").textContent = "Word #" + (idx[1] + 1);
    $("#confirm-1").value = ""; $("#confirm-2").value = "";
    show("step-confirm");
  });

  $("#confirm-btn").addEventListener("click", function () {
    var a = $("#confirm-1").value.trim().toLowerCase(), b = $("#confirm-2").value.trim().toLowerCase();
    var ok = a === state.words[state.confirmIdx[0]] && b === state.words[state.confirmIdx[1]];
    if (!ok) { say("#confirm-msg", "That doesn't match — check your written copy and try again."); return; }
    show("step-pin");
  });

  $("#pin-btn").addEventListener("click", function () {
    var pin = $("#pin-1").value, pin2 = $("#pin-2").value;
    if (pin.length < 6) return say("#pin-msg", "Use at least 6 characters.");
    if (pin !== pin2) return say("#pin-msg", "PINs don't match.");
    var btn = this; btn.classList.add("loading"); btn.disabled = true;
    loadMods().then(function (M) {
      state.derived = deriveAll(M, state.mnemonic);
      return encryptMnemonic(state.mnemonic, pin);
    }).then(function (blob) {
      saveBlob(blob);
      state.mnemonic = null; state.words = null;   // drop plaintext from memory once stored
      renderWallet();
    }).catch(function (e) {
      btn.classList.remove("loading"); btn.disabled = false;
      say("#pin-msg", "Something went wrong: " + e.message);
    });
  });

  function renderWallet() {
    $("#addr-btc").textContent = state.derived.btc;
    $("#addr-sol").textContent = state.derived.sol;
    show("step-wallet");
  }

  $("#unlock-btn").addEventListener("click", function () {
    var pin = $("#unlock-pin").value, blob = loadBlob();
    if (!blob) return say("#unlock-msg", "No wallet found on this device.");
    var btn = this; btn.classList.add("loading"); btn.disabled = true;
    decryptMnemonic(blob, pin).then(function (mnemonic) {
      return loadMods().then(function (M) { state.derived = deriveAll(M, mnemonic); renderWallet(); });
    }).catch(function () {
      btn.classList.remove("loading"); btn.disabled = false;
      say("#unlock-msg", "Wrong PIN, or this device's saved wallet is corrupted.");
    });
  });

  document.querySelectorAll(".copy-addr").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var addr = $(btn.dataset.target).textContent;
      (navigator.clipboard ? navigator.clipboard.writeText(addr) : Promise.reject()).then(function () {
        var orig = btn.textContent; btn.textContent = "Copied"; setTimeout(function () { btn.textContent = orig; }, 1500);
      });
    });
  });

  $("#reveal-seed-link").addEventListener("click", function () {
    var pin = prompt("Enter your PIN to reveal your seed phrase:");
    if (!pin) return;
    var blob = loadBlob();
    decryptMnemonic(blob, pin).then(function (mnemonic) {
      state.mnemonic = mnemonic; state.words = mnemonic.split(" ");
      renderPhrase(mnemonic, "#phrase-grid-2");
      show("step-reveal-only");
    }).catch(function () { alert("Wrong PIN."); });
  });

  function forgetWallet() {
    if (!confirm("This deletes the wallet from THIS DEVICE only. If you haven't safely saved the seed phrase elsewhere, you will permanently lose access to these addresses and anything sent to them. Continue?")) return;
    localStorage.removeItem(STORAGE_KEY);
    location.reload();
  }
  $("#forget-link").addEventListener("click", forgetWallet);
  $("#forget-link-2").addEventListener("click", forgetWallet);

  /* ---------- entry point -------------------------------------------------------------------- */
  if (hasWallet()) { show("step-unlock"); } else { show("step-start"); }
})();
