---
name: motion-library
description: Create motion graphics for Phantom Ghost Studio — lyric videos, kinetic typography, title cards, lower thirds, logo stingers, animated social clips. Use when the user asks for motion graphics, animated text, lyric/visualizer clips, or short animated promos.
---

# Motion Library

Reusable recipes for making motion graphics on-brand for Phantom Ghost Studio.

## Brand tokens

| Token | Value | Use |
|---|---|---|
| ink | `#07080A` | background |
| bone | `#EEECE7` | primary text |
| dim / soft | `#8A8A85` / `#B6B4AE` | secondary text |
| spect | `#B0D0E0` | ghost-blue accent, glows |
| ember | `#F2B441` | highlight / CTA |
| rose | `#D2425F` | alert / emphasis |

Logo: `assets/logo-h.png`, mark: `assets/mark.png`. Fonts: `assets/fonts/`. Existing motion code to reuse: `assets/motion.js`. Sample output: `assets/demo-lyric.mp4`.

## Workflow

1. **Clarify the brief** (only what's missing): format (9:16 / 1:1 / 16:9), duration, text/lyrics, audio, deliverable (MP4, GIF, or HTML).
2. **Pick a recipe** below and fill in the content.
3. **Pick a tool path**:
   - Code-rendered (HTML/CSS/canvas or the `hyperframes-video` skill) for precise typography and brand-exact output.
   - `mcp__vidIQ__vidiq_motion_graphics` or Higgsfield generation for AI-generated motion; confirm credit cost with the user before generating.
4. **Preview, then export.** Check a still frame and the first/last second before the full render.
5. Save outputs under `assets/work/` unless told otherwise.

## Recipes

### Kinetic lyric line
- One line on screen at a time, bone on ink, 1–2 words in ember for the hook.
- In: 0.25s, 12px rise + fade, `cubic-bezier(.2,.8,.2,1)`. Out: 0.15s fade. Time to the beat/word onset, not line start.
- Faint spect glow behind active line; never more than 2 lines visible.

### Title card
- Mark centered, title below in bone, subtitle in dim. Hold 2.5s.
- Scale 0.96→1 over 0.6s with a soft spect bloom pulse; end with a 0.3s fade to ink.

### Lower third
- Ember 3px bar wipes in (0.3s), name in bone slides from the bar (0.35s, 80ms stagger), role in dim.
- Hold 3–4s, exit in reverse in 0.25s. Keep inside the 90% safe area.

### Logo stinger (1.5–2s)
- Spect particle/noise resolves into `mark.png`, a single light sweep across it, wordmark fades in, hard cut or fade to ink.

### Beat-synced visualizer
- Bars or ring in spect, peaks tinted ember; smooth with ~80ms attack / 250ms release; keep the text layer fixed above.

## Quality rules

- 60fps for UI-style motion, 30fps minimum for video; ease everything, no linear moves except loops.
- Text stays readable on mobile: min ~48px at 1080 wide, high contrast, inside safe margins (9:16: avoid top 14% and bottom 20%).
- Max two moving things competing for attention at once.
- Loops must seamlessly match first and last frame.
- Respect `prefers-reduced-motion` for any HTML deliverable.
- Use only assets the client supplied or that we own; no ripped artwork.
