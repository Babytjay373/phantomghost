/* Uptrade — slide-out menu for phones, shared by every page. */
(function () {
  "use strict";
  var svg = function (d) { return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>'; };
  var ITEMS = [
    ["./", "Home", "M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"],
    ["./#buy", "Buy crypto", "M12 5v14M5 12h14"],
    ["sell.html", "Sell crypto", "M12 19V5M6 11l6-6 6 6"],
    ["giftcards.html", "Sell gift cards", "M4 9h16v11H4zM3 6h18v3H3zM12 6v14M12 6C9 1 4 4 8 6M12 6c3-5 8-2 4 0"],
    ["order.html", "Track order", "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-5-5"],
    ["account.html", "Account", "M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 4-6 8-6s8 2 8 6"],
    ["./#faq", "FAQ", "M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.2-1.5 2.4M12 18h.01"],
    ["install.html", "Install app", "M12 3v12M7 10l5 5 5-5M5 21h14"]
  ];

  var css = document.createElement("style");
  css.textContent =
    ".ux-btn,.ux-drawer,.ux-shade{display:none}" +
    "@media(max-width:900px){" +
    "#menu,#links,nav .links{display:none!important}" +
    ".w-head,.legal-nav .in{padding-right:68px!important}" +
    ".ux-btn{display:grid;place-items:center;position:fixed;top:12px;right:14px;z-index:70;width:44px;height:44px;border-radius:12px;" +
    "background:#141821;border:1px solid rgba(255,255,255,.14);color:#fff;cursor:pointer}" +
    ".ux-shade{display:block;position:fixed;inset:0;z-index:110;background:rgba(0,0,0,.66);opacity:0;visibility:hidden;transition:opacity .25s,visibility .25s}" +
    ".ux-drawer{display:flex;flex-direction:column;position:fixed;top:0;bottom:0;left:0;z-index:120;width:min(300px,82vw);overflow-y:auto;" +
    "background:#151A23;color:#E8EAF2;padding:calc(22px + env(safe-area-inset-top)) 18px calc(22px + env(safe-area-inset-bottom));" +
    "transform:translateX(-102%);visibility:hidden;transition:transform .28s ease,visibility .28s;font-family:Inter,-apple-system,sans-serif}" +
    ".ux-open .ux-drawer{transform:none;visibility:visible}.ux-open .ux-shade{opacity:1;visibility:visible}.ux-open{overflow:hidden}" +
    "}" +
    ".ux-brand{font-weight:700;font-size:21px;letter-spacing:-.02em;margin:0 0 18px 4px;display:flex;align-items:center;gap:10px}" +
    ".ux-brand img{width:32px;height:32px}" +
    ".ux-drawer a,.ux-drawer .ux-auth{display:flex;align-items:center;gap:14px;min-height:56px;font-size:16px;font-weight:600;color:inherit;text-decoration:none}" +
    ".ux-ic{width:44px;height:44px;flex:none;display:grid;place-items:center;border-radius:12px;background:#1B202B;border:1px solid rgba(255,255,255,.09)}" +
    ".ux-drawer svg,.ux-btn svg{width:21px;height:21px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}" +
    ".ux-drawer [aria-current] .ux-ic{border-color:#6C8CFF;color:#8FA8FF}" +
    ".ux-drawer .ux-auth{justify-content:center;margin-top:14px;min-height:48px;border:none;border-radius:10px;background:#2F5FFF;color:#fff;cursor:pointer;font-family:inherit}" +
    "@media(prefers-reduced-motion:reduce){.ux-drawer,.ux-shade{transition:none}}";
  document.head.appendChild(css);

  var here = location.pathname.split("/").pop() || "./";
  if (here === "index.html") here = "./";

  var btn = document.createElement("button");
  btn.type = "button"; btn.className = "ux-btn";
  btn.setAttribute("aria-label", "Menu"); btn.setAttribute("aria-expanded", "false");
  btn.innerHTML = svg("M4 7h16M4 12h16M4 17h16");

  var shade = document.createElement("div"); shade.className = "ux-shade";
  var drawer = document.createElement("nav");
  drawer.className = "ux-drawer"; drawer.setAttribute("aria-label", "Menu");
  // The pages style the bare "nav" element, so reset what would leak into the drawer.
  drawer.style.cssText = "border:0;backdrop-filter:none;-webkit-backdrop-filter:none";
  drawer.innerHTML = '<div class="ux-brand"><img src="assets/uptrade-mark.svg" alt="">Uptrade</div>' +
    ITEMS.map(function (i) {
      return '<a href="' + i[0] + '"' + (i[0] === here ? ' aria-current="page"' : "") + '><span class="ux-ic">' + svg(i[2]) + "</span>" + i[1] + "</a>";
    }).join("");

  function set(open) {
    document.documentElement.classList.toggle("ux-open", open);
    btn.setAttribute("aria-expanded", String(open));
    if (open) drawer.querySelector("a").focus({ preventScroll: true });
  }
  btn.addEventListener("click", function () { set(true); });
  shade.addEventListener("click", function () { set(false); });
  drawer.addEventListener("click", function (e) { if (e.target.closest("a,button")) set(false); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") set(false); });

  // Homepage only: keep Log in / Sign up reachable, using the page's own buttons.
  var signup = document.getElementById("nav-signup"), out = document.getElementById("nav-signed-out");
  if (signup && out && !out.hidden) {
    var auth = document.createElement("button");
    auth.type = "button"; auth.className = "ux-auth"; auth.textContent = "Log in or sign up";
    auth.addEventListener("click", function () { signup.click(); });
    drawer.appendChild(auth);
  }

  document.body.appendChild(btn);
  document.body.appendChild(shade);
  document.body.appendChild(drawer);
})();
