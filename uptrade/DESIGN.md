# Design: the bureau rate board

Uptrade looks like the "We buy / We sell" rate board outside a forex bureau. The rate is the product, so the rate board leads every page that sells.

## Tokens (`assets/theme.css`)
- **Theme:** dark by default. Light ("daylight") is set with `data-theme="light"` by `assets/theme.js` and saved under `uptrade_theme`.
- **Board** (the same in both themes): `--board #123526`, `--slot #06140E` (tile cells), `--yellow #F4C430` (figures and the mark), `--board-tx #E8EDE3`, `--board-dim #9DAEA1`.
- **Page in dark:**
  - Surfaces: `--bg #0A1C15`, `--panel #102A20`, `--well #071510` (inputs).
  - Text: `--tx #E8EDE3`, `--soft #B5C3B4`, `--dim #93A597`, `--head #F7F4E8`.
  - Primary button: yellow `--btn` with board-green text.
- **Page in light:**
  - Warm paper `--bg #F3EFE2` and `--panel #FBF9F2`.
  - Ink-green text `--tx #13261D`.
  - Primary button: board green `--btn #0C2119` with yellow text.
- **Status colours:** `--g` (done), `--amber` (waiting), `--red` (failed or not found), `--purple` (manual). Each has a matching `--tint-*` background.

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
