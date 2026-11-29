/* Phantom Ghost — site features: scroll progress + nav spy, work filter + viewer, quote estimator. No dependencies. */
(function () {
  "use strict";
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* ── scroll progress + nav scroll-spy ── */
  var bar = $("#progress");
  var links = $$("#nav-links a[href^='#']").filter(function (a) { return !a.classList.contains("nav-cta"); });
  var map = links.map(function (a) { return { a: a, el: $(a.getAttribute("href")) }; }).filter(function (m) { return m.el; });
  var ticking = false;
  function onScroll() {
    ticking = false;
    var h = document.documentElement, max = h.scrollHeight - h.clientHeight;
    if (bar) bar.style.transform = "scaleX(" + (max > 0 ? Math.min(1, h.scrollTop / max) : 0) + ")";
    var y = window.scrollY + 140, cur = null;
    map.forEach(function (m) { if (m.el.offsetTop <= y) cur = m; });
    map.forEach(function (m) { m.a.classList.toggle("active", m === cur); if (m === cur) m.a.setAttribute("aria-current", "true"); else m.a.removeAttribute("aria-current"); });
  }
  window.addEventListener("scroll", function () { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  onScroll();

  /* ── work filter ── */
  var chips = $$(".filter button"), tiles = $$(".bento .tile");
  chips.forEach(function (c) {
    c.addEventListener("click", function () {
      var f = c.getAttribute("data-f");
      chips.forEach(function (x) { x.setAttribute("aria-pressed", x === c ? "true" : "false"); });
      tiles.forEach(function (t) { t.classList.toggle("dim", f !== "all" && t.getAttribute("data-k") !== f); });
    });
  });

  /* ── fullscreen viewer ── */
  var dlg = $("#viewer");
  if (dlg && typeof dlg.showModal === "function") {
    var body = $(".v-body", dlg), title = $(".v-title", dlg);
    tiles.forEach(function (t) {
      if (t.hasAttribute("data-live")) return;
      t.tabIndex = 0; t.setAttribute("role", "button"); t.setAttribute("aria-label", "View " + ($("b", t) || {}).textContent + " fullscreen");
      function open() {
        var v = $("video", t), im = $("img", t), el;
        if (v) { el = document.createElement("video"); el.src = v.getAttribute("src"); el.poster = v.getAttribute("poster") || ""; el.controls = true; el.autoplay = true; el.loop = true; el.playsInline = true; }
        else if (im) { el = document.createElement("img"); el.src = im.getAttribute("src"); el.alt = im.alt; }
        if (!el) return;
        body.innerHTML = ""; body.appendChild(el);
        title.textContent = ($("b", t) || {}).textContent + " — " + ($("small", t) || {}).textContent;
        dlg.showModal();
      }
      t.addEventListener("click", open);
      t.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    });
    function close() { body.innerHTML = ""; if (dlg.open) dlg.close(); }
    $(".v-close", dlg).addEventListener("click", close);
    dlg.addEventListener("click", function (e) { if (e.target === dlg) close(); });
    dlg.addEventListener("close", function () { body.innerHTML = ""; });
  }

  /* ── quote estimator ── */
  var est = $("#estimator");
  if (est) {
    var PK = { visualiser: { n: "Visualiser", p: 60, d: 1, opt: "Visualiser ($60)" },
               lyric: { n: "Lyric video", p: 120, d: 2, opt: "Lyric video ($120)" },
               release: { n: "Release package", p: 260, d: 5, opt: "Release package ($260)" } };
    var EXTRA = 20; // third and later change rounds
    var sel = "lyric", extra = 0;
    var out = { total: $("#q-total"), dep: $("#q-dep"), bal: $("#q-bal"), eta: $("#q-eta"), n: $("#q-extra-n") };
    var opts = $$("[data-pk]", est);
    function money(n) { return "$" + n; }
    function render() {
      var pk = PK[sel], total = pk.p + extra * EXTRA;
      out.total.textContent = money(total);
      out.dep.textContent = money(total / 2);
      out.bal.textContent = money(total / 2);
      out.n.textContent = extra;
      var d = new Date(); d.setDate(d.getDate() + pk.d);
      out.eta.textContent = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
      opts.forEach(function (o) { o.setAttribute("aria-checked", o.getAttribute("data-pk") === sel ? "true" : "false"); });
    }
    opts.forEach(function (o) { o.addEventListener("click", function () { sel = o.getAttribute("data-pk"); render(); }); });
    $("#q-minus").addEventListener("click", function () { extra = Math.max(0, extra - 1); render(); });
    $("#q-plus").addEventListener("click", function () { extra = Math.min(5, extra + 1); render(); });
    $("#q-go").addEventListener("click", function () {
      var s = $("#b-service"), notes = $("#b-notes"), pk = PK[sel];
      if (s) s.value = pk.opt;
      if (notes && !/Estimate:/.test(notes.value)) notes.value = "Estimate: " + pk.n + (extra ? " + " + extra + " extra change round(s)" : "") + " = " + money(pk.p + extra * EXTRA) + ".\n" + notes.value;
      else if (notes) notes.value = notes.value.replace(/Estimate:.*\n?/, "Estimate: " + pk.n + (extra ? " + " + extra + " extra change round(s)" : "") + " = " + money(pk.p + extra * EXTRA) + ".\n");
      var b = $("#book"); if (b) b.scrollIntoView({ behavior: "smooth" });
    });
    render();
  }

  /* ── free sample form → email ── */
  var sf = $("#sampleform");
  if (sf) {
    sf.addEventListener("submit", function (e) {
      e.preventDefault();
      var f = sf.elements, err = $("#s-err");
      if (!f.name.value.trim() || !f.contact.value.trim()) { err.textContent = "Add your name and how to reach you."; return; }
      var link = f.track.value.trim();
      if (!/^https?:\/\/\S+\.\S+/i.test(link)) { err.textContent = "Add a link to your track (starting with https://)."; return; }
      err.textContent = "";
      var body = "Hi Dennis,\n\nI would like a free 15-second sample.\n\n" +
        "Artist: " + f.name.value.trim() + "\n" +
        "Contact: " + f.contact.value.trim() + "\n" +
        "Track: " + link + "\n" +
        "Palette: " + f.palette.value + "\n" +
        (f.notes.value.trim() ? "\nLyrics / notes:\n" + f.notes.value.trim() + "\n" : "");
      window.location.href = "mailto:ixtjay36@gmail.com?subject=" + encodeURIComponent("Free 15-second sample: " + f.name.value.trim()) + "&body=" + encodeURIComponent(body);
    });
  }
})();
