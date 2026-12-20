/* Uptrade — a small persistent "chat with us" widget (WhatsApp + Telegram), shown on every page.
   Reads window.UPTRADE from config.js; shows nothing for a channel left blank there. Self-
   contained (injects its own styles) so every page just needs one extra <script> tag. */
(function () {
  "use strict";
  var CFG = window.UPTRADE || {};
  var WHATSAPP_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5 8.4 8.4 0 0 1-4-1L3 20l1-5.5a8.4 8.4 0 0 1-1-4A8.5 8.5 0 0 1 11.5 2 8.5 8.5 0 0 1 21 11.5Z"/></svg>';
  var TELEGRAM_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4 20-7Z"/></svg>';

  var items = [];
  if (CFG.whatsapp) items.push({ href: "https://wa.me/" + String(CFG.whatsapp).replace(/\D/g, ""), label: "WhatsApp", icon: WHATSAPP_ICON });
  if (CFG.telegram) items.push({ href: "https://t.me/" + String(CFG.telegram).replace(/^@|^https?:\/\/t\.me\//i, ""), label: "Telegram", icon: TELEGRAM_ICON });
  if (!items.length) return;   // nothing configured yet — stay invisible rather than show dead links

  var style = document.createElement("style");
  style.textContent =
    ".uptrade-support{position:fixed;right:18px;bottom:18px;z-index:60;display:flex;flex-direction:column;gap:8px;align-items:flex-end;" +
    "font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif}" +
    ".uptrade-support a{display:flex;align-items:center;gap:8px;background:var(--support-bg,#131A24);border:1px solid var(--support-line,rgba(255,255,255,.16));color:var(--support-tx,#F3F6FA);" +
    "font:600 13px/1 inherit;padding:11px 16px;border-radius:99px;text-decoration:none;box-shadow:0 8px 24px -8px rgba(0,0,0,.6);" +
    "transition:transform .15s ease,border-color .15s ease}" +
    ".uptrade-support a:hover{transform:translateY(-2px);border-color:var(--accent,#5C8BFF)}" +
    ".uptrade-support a:active{transform:translateY(0) scale(.96)}" +
    ".uptrade-support svg{width:16px;height:16px;flex:none}" +
    "@media(max-width:480px){.uptrade-support{right:14px;bottom:14px}.uptrade-support a span{display:none}.uptrade-support a{padding:13px;border-radius:50%}}" +
    "@media(prefers-reduced-motion:reduce){.uptrade-support a{transition:none}}";
  document.head.appendChild(style);

  var wrap = document.createElement("div");
  wrap.className = "uptrade-support";
  items.forEach(function (it) {
    var a = document.createElement("a");
    a.href = it.href; a.target = "_blank"; a.rel = "noopener"; a.setAttribute("aria-label", "Chat with us on " + it.label);
    a.innerHTML = it.icon + "<span>" + it.label + "</span>";
    wrap.appendChild(a);
  });
  document.body.appendChild(wrap);
})();
