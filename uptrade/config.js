/* Uptrade — site settings. Fill these in before launch.
   Nothing is sent anywhere automatically: requests open the visitor's email or WhatsApp with the details filled in. */
window.UPTRADE = {
  siteUrl: "https://phantomghost.online/uptrade",   // used for the canonical/OG tags in index.html — update there too
  ratesUrl: "https://uptrade-rates.ixtjay36.workers.dev/rates",
  apiBase: "",           // only needed if it differs from ratesUrl's origin — the order-status page uses this + "/order/:id". Leave blank to derive it from ratesUrl.
  fiat: "GHS",           // shown until the rate service answers; the service sends the real value
  minUsd: 3,             // smallest order you accept
  maxUsd: 1000,          // largest order you accept
  contactEmail: "",      // e.g. "trade@yourdomain.com"  (required for requests to work)
  whatsapp: "233591357176",  // from 0591357176, assuming Ghana (+233) — correct this if that's wrong
  telegram: ""           // your bot's username (just the name, no @ or t.me/) — see worker/README.md's "Telegram support bot" section. Leave blank to hide the Telegram link.
};
