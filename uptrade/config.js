/* Uptrade — site settings. Fill these in before launch.
   Nothing is sent anywhere automatically: requests open the visitor's email or WhatsApp with the details filled in. */
window.UPTRADE = {
  ratesUrl: "",          // your deployed rate service, e.g. "https://uptrade-rates.YOURNAME.workers.dev/rates" (see worker/README.md)
  fiat: "GHS",           // shown until the rate service answers; the service sends the real value
  contactEmail: "",      // e.g. "trade@yourdomain.com"  (required for requests to work)
  whatsapp: "",          // digits only with country code, e.g. "233XXXXXXXXX" (optional)
  // Optional: if you sign up with a licensed on-ramp provider, put its checkout URL builder here.
  // Example: function (o) { return "https://buy.provider.com/?apiKey=KEY&currencyCode=" + o.coin + "&walletAddress=" + encodeURIComponent(o.wallet); }
  onRampUrl: null
};
