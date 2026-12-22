# Design: Uptrade wallet style

Charcoal wallet-app surfaces with royal blue actions. The site feels like a native wallet on phones and a centred dashboard on desktop. Today's rate stays the first thing on the homepage.

## Tokens (`assets/theme.css`)
Owner's palette: royal blue **#2F6BFF**. Dark mode is charcoal; light mode is white with blue.

| Role | Dark (default) | Light |
|---|---|---|
| Page | `--bg #111111` | `--bg #F5F7FB` |
| Card | `--panel #1C1C1E` | `--panel #FFFFFF` |
| Raised / input | `--raised #242426`, `--well #2A2A2D` | `--well #F3F5FA` |
| Text | `--tx #F2F2F3`, `--soft #B6B6BC`, `--dim #9A9AA1` | `--tx #0E1526`, `--soft #475169`, `--dim #596379` |
| Primary button | `--btn #2F6BFF`, white text | `--btn #2F6BFF`, white text |
| Secondary button | `--btn2 #2A2A2D` | `--btn2 #EBEFF8` |
| Blue text / links | `--accent #5C8BFF`, `--link #7FA3FF` | `--accent #2F6BFF`, `--link #2456D9` |
| Glass (nav, tab bar, sheets) | `--glass rgba(28,28,30,.78)` + blur | `--glass rgba(255,255,255,.82)` + blur |

- **Status pills:** green `--g` (done), amber `--amber` (waiting), red `--red` (failed), purple `--purple` (manual check). Each has a matching `--tint-*` background.
- **Contrast:** all text is WCAG AA. White on the blue button is 4.5:1, and the blue icons on secondary buttons are 3.9:1 or more (icons need 3:1).

## Type
- Inter (variable, all weights), self-hosted at `assets/fonts/inter.woff2`.
- Headings: 700 weight, −0.025 to −0.035em tracking.
- Numbers use tabular figures.

## Shape
- Cards: 16px radius, or 20px for the order and account cards. A 1px subtle border and no shadow.
- Inputs: 12px radius, filled (`--well`).
- Buttons and pills are fully round. The quick actions are 56px circles.
- Modals open as glass sheets: centred on desktop, sliding up from the bottom on phones.

## Components
- **Top bar:** glass with blur. On phones the menu opens as a solid rounded panel.
- **Bottom tab bar** (phones, ≤760px): Home, Buy, Sell, Track, Account. The current page is marked with `aria-current="page"`.
- **Quick actions** (homepage): Buy, Sell, Track, Account.
- **Rate card:** coin icons, buy rate in blue and sell rate in white. Changed digits flip when the live rate refreshes. Shimmer skeletons show while loading.
- **Grouped lists:** steps, safety notes, market prices and FAQ sit in one rounded card each, separated by dividers. No grids of identical cards.

## Rules
- No fake features: gift cards, 2FA and similar only appear once a real backend exists.
- No invented stats or testimonials.
- Every element ID the scripts read must stay.
- Pages must fit 320px wide with no sideways scroll.
