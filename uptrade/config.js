/* Uptrade — site settings. Fill these in before launch.
   Nothing is sent anywhere automatically: requests open the visitor's email or WhatsApp with the details filled in. */
window.UPTRADE = {
  siteUrl: "https://YOUR-DOMAIN",   // used for the canonical/OG tags in index.html — update there too
  ratesUrl: "",          // your deployed rate service, e.g. "https://uptrade-rates.YOURNAME.workers.dev/rates" (see worker/README.md)
  fiat: "GHS",           // shown until the rate service answers; the service sends the real value
  minUsd: 3,             // smallest order you accept
  maxUsd: 500,           // largest order you accept
  contactEmail: "",      // e.g. "trade@yourdomain.com"  (required for requests to work)
  whatsapp: ""           // digits only with country code, e.g. "233XXXXXXXXX" (optional)
};
