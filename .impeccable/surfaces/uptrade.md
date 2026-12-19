# Surface brief: Uptrade (all pages)

- Scope: `uptrade/index.html` (primary), `sell.html`, `order.html`, `sell-order.html`, `account.html`, shared `assets/theme.css`.
- Mode: homepage is Persuade (the visitor decides to buy); the sub-pages are Operate (place, pay for and track an order).
- Audience: people in Ghana (and beyond) buying and selling USDT and BTC with cedis, mostly on phones.
- Job: show today's rate plainly, take an order, and show its status.
- Proof: the live rate from the worker and live CoinGecko reference prices. Nothing else is claimed.
- Constraints:
  - Dark by default with a light toggle (owner's pin).
  - The brand name "Uptrade".
  - Every element ID that the scripts read must stay.
  - No invented stats or testimonials.
  - No glow, glass or gradient blobs (the owner named these as slop).
  - No identical icon-card grids.

## Direction contract

THESIS: The rate is the product, so the page is a bureau rate board, not a crypto landing page. It refuses the category default: navy-black with neon glow, a centred hero and icon-card grids.

OWN-WORLD:
- A deep board green ground, with chalk-white text and letter-board yellow figures.
- Figures sit in recessed split tiles, one per character, in Archivo condensed with tabular numerals.
- Hairline ruled rows instead of cards.
- Primary buttons are yellow with board-green text.
- The board itself stays a green object even in the light theme, set on warm paper.

STORY: The visitor reads today's buy and sell rate in cedis and believes it is current because it shows when it last changed. They fill one order slip beside it and get a confirmed quote before paying.

FIRST VIEWPORT:
- Desktop: the headline, then the rate board (USDT and BTC rows, buy and sell columns, updated time) on the left 7 of 12 columns. The order slip is on the right 5 columns, and its coin and amount fields are visible.
- Mobile: headline, then board, then "Buy crypto" and "Sell USDT", with the slip directly below.

FORM: Forex bureau "We buy / We sell" rate board, first of seven grounded candidates. The signature interaction: changed digits flip in their tiles when the live rate refreshes. seed: none (unavailable). The concept-seed launcher was not run: it is an unaudited native binary.

FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
