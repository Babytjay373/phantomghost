# Design: the bureau rate board

Uptrade looks like the "We buy / We sell" rate board outside a forex bureau. The rate is the product, so the rate board leads every page that sells.

## Tokens (`assets/theme.css`)
Owner's palette: royal blue **#2F6BFF**, near-black in dark mode and white in light mode. There is no green or yellow except the status colours.
- **Theme:** dark by default. Light is set with `data-theme="light"` by `assets/theme.js` and saved under `uptrade_theme`.
- **Dark:**
  - Surfaces: `--bg #05070C`, `--panel #0B0F18`, `--well #030409` (inputs).
  - Text: `--tx #E7ECF7`, `--soft #AAB4CA`, `--dim #8590A8`, `--head #F5F7FC`.
  - Blue for text and focus: `--accent #5C8BFF`, `--link #6E98FF`.
  - Buttons: `--btn #2F6BFF` with white text.
  - Board: `--board #090C14`, `--slot #020307`, figures `--fig #6E98FF`.
- **Light:**
  - Surfaces: `--bg #FFFFFF`, `--bg2 #F3F6FD`.
  - Text: `--tx #0E1526`, `--soft #475169`, `--dim #596379`.
  - Blue: `--accent #2F6BFF`, `--link #2456D9`.
  - Buttons: `--btn #2F6BFF` with white text.
  - Board: `--board #F3F6FD`, white tiles, figures `--fig #1F4FD8`.
- **Status colours:** `--g` (done), `--amber` (waiting), `--red` (failed or not found), `--purple` (manual). Each has a matching `--tint-*` background.
- **Contrast:** every text pair is AA or better. Body text is 5.5:1 or higher; white on the blue button is 4.5:1.

## Type
- Archivo, a variable font served from `assets/fonts/archivo.woff2`. It is the only font file.
- Body text: 16px, normal width.
- Headings: `font-stretch:72–78%`, weight 700, tracking −0.015 to −0.02em.
- Rate figures: `font-stretch:70%`, weight 600, tabular numerals.

## Components
- **Rate board** (`.board`, `.board-t`, `.tiles`): every character of a rate sits in its own recessed tile, `.d`. When the live rate refreshes, the characters that changed flip (`.flip`, 420ms ease-out, staggered 35ms). Long figures get `.tiles.long`.
- **Order slip** (`.slip`): the form panel. Its estimate total (`.est`) sits under a dashed tear line.
- **Ruled lists** instead of card grids: the how-it-works sequence (`.seq`), the market table (`.mkt`), the FAQ and the balances.
- **Posted notice** (`.notice`): the one fully bordered panel, used for the safety rules.
- **Buttons:** 8px radius, 48px tall, 40px for `.btn-sm`.
- **Panels:** 14px radius, a 1px border and no shadow. Only the modal and the board in light mode carry a shadow.
- **Icons:** inline SVG with a 2px stroke. No glyph or emoji icons.

## Rules
- No glow, glass, gradient blobs or identical icon-card grids.
- No eyebrow labels.
- Only real rates and real copy; never invented stats.
- Every element ID the scripts read must stay.
- Pages must fit 320px wide with no sideways scroll.
