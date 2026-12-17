---
name: Vuurtoren
description: The vuurtoren.app site as a Dutch classroom wall chart, with words pinned to the things they name.
colors:
  paper: "#ece5d9"
  surface: "#f3ede3"
  surface-2: "#e5ddcf"
  sheet: "#f7f2ea"
  ink: "#2e2721"
  muted: "#6e6457"
  line: "#ddd3c3"
  line-strong: "#cbbfac"
  amber: "#8f5a1f"
  amber-ink: "#f6f0e6"
  amber-soft: "#efe2cc"
  tower: "#5b4636"
  known: "#4a7a52"
  learning: "#b5643f"
  learning-soft: "#f1dccd"
  beam: "rgb(255 214 140 / 0.5)"
  pair1: "#c98a2e"
  pair2: "#3f72b8"
  pair3: "#5f9447"
typography:
  display:
    fontFamily: "Bricolage Grotesque, system-ui, sans-serif"
    fontSize: "clamp(44px, 5.6vw, 80px)"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Bricolage Grotesque, system-ui, sans-serif"
    fontSize: "clamp(30px, 3.6vw, 48px)"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Bricolage Grotesque, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  lede:
    fontFamily: "Bricolage Grotesque, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "Bricolage Grotesque, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.6
  reading:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "clamp(20px, 2.1vw, 27px)"
    fontWeight: 400
    lineHeight: 1.6
  tag-nl:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "22px"
    fontWeight: 600
  tag-en:
    fontFamily: "Bricolage Grotesque, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 500
  label:
    fontFamily: "Bricolage Grotesque, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "0.02em"
rounded:
  none: "0px"
  window: "6px"
  bezel: "34px"
  dot: "50%"
spacing:
  u: "8px"
  pad: "clamp(14px, 2.8vw, 40px)"
  bleed: "calc(var(--pad) + 8px)"
  gutter: "calc(var(--bleed) + clamp(0px, 1.2vw, 16px))"
  stack: "20px"
  colgap: "calc(2 * var(--bleed) + clamp(16px, 3vw, 48px))"
  sec: "clamp(80px, 10vw, 128px)"
  max: "1280px"
components:
  button-primary:
    backgroundColor: "{colors.amber}"
    textColor: "{colors.amber-ink}"
    rounded: "{rounded.none}"
    padding: "12px 22px"
    height: "48px"
  button-primary-hover:
    backgroundColor: "{colors.tower}"
    textColor: "{colors.sheet}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "12px 22px"
    height: "48px"
  button-secondary-hover:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.sheet}"
  button-small:
    padding: "8px 16px"
    height: "40px"
  chart:
    backgroundColor: "{colors.sheet}"
    rounded: "{rounded.none}"
    padding: "5px"
  nav:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    height: "64px"
  word-tag:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.ink}"
    typography: "{typography.tag-nl}"
    rounded: "{rounded.none}"
  word-tag-new:
    backgroundColor: "{colors.learning-soft}"
    textColor: "{colors.ink}"
  label-chip:
    textColor: "{colors.amber}"
    typography: "{typography.label}"
    rounded: "{rounded.none}"
    padding: "3px 6px 2px"
---

# Design System: Vuurtoren

## Overview

**Creative North Star: "The Schoolplaat"**

The site is a Dutch classroom wall chart: one drawn scene where words are labelled on the things they name, the way you actually learn them. Every section is another plate hung down the same wall. A plate is a mounted sheet with a double tower-brown rule, a title strip across its top, and a drawing, demo or list in its body. There are no split heroes with a screenshot, no rows of feature cards, no grid backgrounds.

The material is paper and ink. Line drawings in ink stroke, hatching for shade, an amber wash for light (the lighthouse beam). Labels are small printed tags with a hairline leader and a pin dot. Corners are square-cut; depth comes from rules, not shadows. The palette is the owner's own and does not change.

All words on the site are the owner's. Design never adds copy to fill a layout: no labels above headings, no invented captions or eyebrows.

**Key Characteristics:**

- Mounted plates: sheet on paper, double tower-brown rule, title strip then body.
- One alignment line: text sits on the gutter, chart frames hang outside it.
- Printed word tags: Dutch in Literata, English in amber, a leader and a pin.
- Square-cut, flat, ink-ruled; the only round things are dots, pins and the phone bezel.
- Complete without motion; motion only draws in what is already there.

## Colors

Warm paper and brown ink, one amber accent, and a small set of learning-state colors that come from the app itself. Light values are in the frontmatter; the dark set lives in `site/chart.css` (`prefers-color-scheme: dark` and `[data-theme="dark"]`) and in the sidecar.

### Primary

- **Lantern Amber** (amber): the one accent. Primary button, English half of a word tag, current nav underline, focus ring, link underlines, filled roadmap stops, the lighthouse fire.

### Secondary

- **Tower Brown** (tower): the frame color. The double rule of every chart, the title-strip rule, the nav's bottom rule, index tabs, the phone bezel, primary-button hover.

### Tertiary

- **Learning Rust** (learning) with **Learning Blush** (learning-soft): a word being learned. Highlighted new words in text, the "new" tag variant, the tap ring in the hero.
- **Known Green** (known): words already known, in demos only.
- **Pair Ochre / Pair Blue / Pair Green** (pair1-3): side-by-side alignment underlines, in demos only.
- **Beam** (beam): the translucent amber wash of the lighthouse beam and its light.

### Neutral

- **Wall Paper** (paper): page background; the wall the charts hang on.
- **Chart Sheet** (sheet): the face of every chart, tag and menu.
- **Surface / Surface 2** (surface, surface-2): quiet fills inside demos (chat bubbles, stages).
- **Ink** (ink): text, drawing strokes, tag boxes, secondary-button border.
- **Pencil** (muted): secondary text, captions, platforms line.
- **Hairline / Rule** (line, line-strong): dividers between rows, dashed roadmap path, small chip borders.
- **Amber Wash** (amber-soft): selection, menu hover, grammar marks, flat drawing fills.

### Named Rules

**The Owner's Palette Rule.** The palette is the owner's original, light and dark. Do not add, tune or replace a color; new needs are met with existing tokens or `color-mix` of them.

**The One Accent Rule.** Amber is the only accent. Learning and pair colors belong to the app's reading states and appear only where those states are shown.

## Typography

**Display Font:** Bricolage Grotesque (with system-ui), self-hosted variable 200-800
**Body Font:** Bricolage Grotesque 400-700 for UI and running text
**Reading Font:** Literata (with Georgia), self-hosted variable, roman and italic

**Character:** A tight, heavy grotesque for the chart's printed titles, and a bookish serif for anything that is Dutch text to be read. The split is semantic: Literata means "this is the language you read".

### Hierarchy

- **Display** (800, clamp(44px, 5.6vw, 80px), 0.95): the h1 in the hero's title strip only.
- **Headline** (800, clamp(30px, 3.6vw, 48px), 1.0): each plate's h2, left in the title strip. A free-standing h2 on a letter or closing sheet (Why I made it, Start reading) uses the base h2, clamp(32px, 4.2vw, 56px).
- **Title** (700, 20px, 1.2): h3 inside plates.
- **Lede** (400, 19px, 1.55): the paragraph on the right of a title strip; max 34em.
- **Body** (400, 17px, 1.6): running text, lists, nav (16px).
- **Reading** (Literata 400, clamp(20px, 2.1vw, 27px), 1.6): Dutch sentences in demos, the hero's page text, letters; max 760px.
- **Tag** (Literata 600 22px over Bricolage 500 15px amber): the printed word tag.
- **Label** (600, 12px, 0.02em): small bordered chips such as Beta and Planned.

### Named Rules

**The Literata Is Dutch Rule.** Literata is for text being read: Dutch sentences, the Dutch half of a tag, the signed letter. Interface text and English stay in Bricolage.

**The No Kicker Rule.** Nothing sits above a heading. A heading starts its plate.

## Layout

One centered column, max 1280px, with a gutter of `--gutter`. Pages are a vertical stack of plates separated by `--sec` (80-128px); the last plate also gets `--sec` below it.

**The Gutter Line Rule.** All text starts on the gutter line. A chart's frame hangs outside it by `--bleed` (`--pad` + 8px: its 2px border, 5px gap, 1px inner rule) through a negative inline margin, so the text inside a plate lines up with the text outside it.

**The One Scale Rule.** Spacing comes from one scale: `--sec` between plates, `--stack` (20px) between stacked items, `--colgap` between the two columns of a title strip or split, `--pad` inside a frame. Odd gaps are a step of the 8px module.

Title strips and splits are a 5fr / 7fr grid (heading left, copy right), aligned to the end in the hero and to the start in plates. A title strip whose copy cell is empty collapses to one column. The plate body follows the same two columns: its figure, demo or sentence sits in the right column on the line of the copy above it, and only wide things (device columns, the route, install steps, tables, two-plate grids) span the whole sheet. Breakpoints at 900px (strips and splits stack, sticky reading turns off), 600px and 420px (buttons go full width, the hero drawing crops to the lighthouse). Works at 390px.

## Elevation & Depth

Flat. Depth is made by rules and paper: a chart is a lighter sheet on the darker wall, framed by a double rule. No shadow is used to lift a plate, card or button.

### Shadow Vocabulary

- **Floating overlay** (`box-shadow: 0 12px 28px rgb(46 39 33 / 0.16)`; word tip `0 8px 24px rgb(0 0 0 / 0.14)`): only on things that float over the page, the Products menu and the word tooltip.
- **Underline as inset** (`box-shadow: inset 0 -2px 0 <color>`): marks words in text (new, grammar, pair colors). This is a printed underline, not elevation.

### Named Rules

**The Mounted Not Lifted Rule.** Plates are mounted on the wall, never floating above it. If something needs emphasis, give it a rule or the amber wash, not a shadow.

## Shapes

Square-cut. Charts, buttons, tags, chips, menus, cards, panels, tables and tabs have no radius. Rules carry the form: 2px tower for frames and strip dividers, 1px tower for the inner frame, 1.5px ink for tags and paper slips, 1px line-strong for row hairlines, dashed line-strong for paths and planned things. Round shapes are reserved for dots: tag pins (r 3.5), fact bullets (12px amber ring), roadmap stops, place markers, the tap ring. The drawn devices keep their own form: the desktop window at 6px, the phone bezel at 34px with an 8px tower border.

## Components

### Buttons

- **Shape:** square-cut (0), 2px border, min-height 48px, 12px 22px, Bricolage 700 17px.
- **Primary:** amber fill, amber-ink text. One per group: Download.
- **Secondary:** transparent with an ink border.
- **Hover / Focus:** primary goes to tower; secondary fills with ink and turns its text to sheet; 0.2s color transitions. Focus is a 2px amber outline, 3px offset.
- **Small:** 40px, 8px 16px, 15px (nav Download).

### Chart (signature)

The mounted sheet. Sheet background, 2px tower border, 5px padding, then an inner frame with a 1px tower rule. It hangs outside the gutter by `--bleed`. Hover on a linked chart turns the outer rule amber.

### Plate (signature)

A chart used as a section: double tower rule, then the **title strip** (h2 left, copy right on a 5/7 grid, `--pad` inside), a 2px tower rule, then the **plate body** (`--pad` inside, same 5/7 grid) holding the drawing, demo, list or route in the right column, or across the sheet when it is wide. Demos start on the plate's text line, left-aligned, not centered. The hero plate is the same with the h1 and a caption strip under the drawing. A tabbed panel or column split inside a plate uses single rules, never a second double frame.

### Printed Word Tag (signature)

A square sheet box with a 1.5px ink rule: the Dutch word in Literata 600 on top, the English in Bricolage 500 amber under it. A hairline ink leader (1.3px) runs from the box to a pin dot on the thing it names. The "new" variant is learning-soft with a 2px learning rule. In the Gloss mode of the reading demo the same tag sits on words in running text.

### Navigation

A sticky rail with a 2px tower rule under it, 64px tall, paper at 94% so content passes faintly behind. Wordmark in Bricolage 800 23px with the drawn logo and an amber Beta chip; links at 16px; the current page underlined in amber 2px, offset 6px. Products opens a square sheet menu framed in tower.

### Index Tabs

Mode switches (Read, Gloss, Cloze, Side by side) and the Desktop / Phone switch are tabs hung off the top of a panel: 2px tower border, the selected tab's bottom merges into the sheet.

### Chips and Lists

- **Label chip:** 12px 600, 1.5px border in currentColor (amber for Beta, line-strong for Planned), square.
- **Facts list:** a 12px amber ring for the bullet, never a glyph.
- **Places / route:** rows on hairlines with ink dot markers; planned items dashed in muted.

### Drawings

SVG line art in the chart's own strokes: ink 2.2px round caps, ink-thin 1.3px, sea lines 1.6px, hatching at 1px / 45% opacity, fills in sheet, amber-soft and amber, the beam in `beam`. Marks such as ticks and arrows are drawn in this language, never set as glyphs or emoji.

### Motion

Everything is complete without motion. Where it plays:

- **Draw and reveal on scroll:** `view()` timelines scrub drawings (stroke dash), the memory curve, grammar marks, gaps, messages and roadmap stops in as their plate enters; ease `cubic-bezier(0.16, 1, 0.3, 1)` for timed entrances.
- **Hero:** the tags pin themselves on once; a 9s loop taps a word and its legend answers; the beam breathes over 9s.
- **Reading:** on screens 900px and wider the reading plate is sticky and the modes change with the scroll.
- **Reduced motion, or no scroll timelines:** final states, nothing moves.

## The App

The app takes this look through `apps/web/src/siteLook.css`: square corners, the sheet and tower colors, and Bricolage for page titles. Its own tokens, motion and rewards are in `docs/dev/design-system.md`.

**The App Rule.** In the app green is the success color next to amber, and progress shows as days in a row, week marks, stamps for passed checks, a weekly postcard and a ribbon on finished books. We use no XP, gems, leaderboards, mascots or confetti.

## Do's and Don'ts

### Do:

- **Do** put every new section on a plate: double tower rule, title strip (h2 left, copy right), rule, body.
- **Do** keep text on the gutter line and hang frames outside it by `--bleed`.
- **Do** space with `--sec`, `--stack`, `--colgap` and `--pad` only.
- **Do** label things with printed word tags: Literata Dutch, amber English, a hairline leader to a pin.
- **Do** draw icons and marks as ink line in the chart's stroke widths.
- **Do** make every element complete without motion, and let `prefers-reduced-motion` show the final state.
- **Do** use the owner's words exactly as written.

### Don't:

- **Don't** put a label, kicker or eyebrow above a heading.
- **Don't** add, reword or remove copy to make a layout work.
- **Don't** change or extend the palette.
- **Don't** round corners on charts, buttons, tags or cards, or use shadows to lift them.
- **Don't** add a grid background or a row of feature cards; a split hero with a screenshot beside a headline is the thing this world replaces.
- **Don't** nest a second double frame inside a plate; use single rules inside.
- **Don't** set icons as glyphs or emoji.
