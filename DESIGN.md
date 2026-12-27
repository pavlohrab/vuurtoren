---
name: Vuurtoren
description: The website vuurtoren.app, in the look of the app. Light paper, one brown line and large Dutch sentences.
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
  cloth: "#17474c"
  cloth-ink: "#f6f0e6"
  night: "#14202a"
typography:
  display:
    fontFamily: "Bricolage Grotesque, system-ui, sans-serif"
    fontSize: "clamp(44px, 7vw, 96px)"
    fontWeight: 800
    lineHeight: 0.95
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Bricolage Grotesque, system-ui, sans-serif"
    fontSize: "clamp(32px, 4.6vw, 60px)"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.025em"
  subhead:
    fontFamily: "Bricolage Grotesque, system-ui, sans-serif"
    fontSize: "30px"
    fontWeight: 800
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Instrument Sans, Inter, sans-serif"
    fontSize: "20px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  lede:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "19px"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.6
  reading:
    fontFamily: "Literata, Georgia, serif"
    fontWeight: 400
rounded:
  none: "0px"
spacing:
  gut: "clamp(16px, 4vw, 40px)"
  sec: "clamp(56px, 6vw, 80px)"
  max: "1200px"
components:
  button-primary:
    backgroundColor: "{colors.amber}"
    textColor: "{colors.amber-ink}"
    rounded: "{rounded.none}"
    padding: "8px 16px"
    height: "44px"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    rounded: "{rounded.none}"
    padding: "8px 16px"
    height: "44px"
---

# Design System: Vuurtoren

## Overview

The website has the look of the app on a computer. Every page starts with a sheet of light paper from edge to edge, with the title and the main thing of the page on it, and one brown line closes the sheet. Below it the parts of the page stand on darker paper, on more light sheets or on the green cloth.

The sources are in `site/src`: `parts.mjs` has the shared parts, `styles/site.css` the shared styles, and `styles/pages.css` and `pages-2.css` the styles of single pages. `site/README.md` says how to build and check the site.

All words on the site are the owner's. A change of the look adds, rewords or removes no text.

## Colors

The colors are those of the app, light and dark. Don't add or change one. The dark values are the app's own, in `site/src/app/app.css`, and those of the website alone are at the top of `site.css`.

- **Paper** (`--bg`) is the page, and **sheet** (`--sheet`) the lighter paper on top of it.
- **Tower** (`--tower`) is the brown line of 2 px under a sheet. **Line-strong** is the thin line of 1 px between rows and columns.
- **Amber** (`--accent`) is the one accent: the main button, links and the ring around what has the focus. Text on paper uses ink and muted.
- **Learning** and **known** show only what they show in the app, such as a new word in a text or a right answer.
- **Cloth** (`--cloth`) is the green band, taken from the cover of a story. A page has it once.
- **Night** is the dark blue of the download at the end of Home, the same in light and dark.

## Typography

- **Bricolage Grotesque** is for the titles of pages and parts.
- **Instrument Sans** is for small titles inside a part.
- **Inter** is for running text and buttons.
- **Literata** is for Dutch that is there to be read, and for the owner's letter.

The sizes of the titles are set once, at the top of `site.css`: `--t-page` for a page (44 to 96 px), `--t-part` for a part (32 to 60 px), `--t-act` for the download, and `--t-sub` for a part inside a part (30 px). The owner decided on 25 December 2026 that no title or text gets smaller than on the website of 0.5.1. Nothing stands above a title.

## Layout

The text stands in one column of at most 1200 px, with `--gut` at each side. The sheets and bands go to the edges of the screen. `--sec` is the space above and below a part, the same on every page.

- `.v-top` is the first sheet of a page.
- `.v-band` is a light sheet further down, between two brown lines.
- `.v-cloth` is the green band.
- `.v-head` is the title of a part with its text beside it, over a thin line. Below 900 px the text stands under the title.
- `.v-rows` are rows with a thin line between them.
- `.v-cols` are open columns with a thin line between them. On a phone they become rows.

A list is made of rows or columns and never of framed cards. A frame is for something the visitor can use, such as a flashcard or an exercise, and for a window of the app.

The site is checked from 320 to 1440 px wide, and with text at 200%.

## Elevation and shapes

Corners are square and the paper has no shadow. Only the laptop, the phone and a window of the app have a shadow, and so does a menu or card that opens over the page. The laptop and the phone keep the round corners of a real device.

## Components

- **Buttons** are 44 px high. The main one is filled with amber and stands once in a group. The others have a thin line around them.
- **The menu bar** stands on light paper with a thin line under it and stays at the top. Below 860 px the links are behind Menu. The page you are on has a brown line under its name.
- **Links to another page** are amber with a drawn arrow (`.v-link`). The arrow never stands alone on a line.
- **Drawings** are the lighthouse, the sea and the map of the coast, in ink lines with an amber beam. Dutch words are pinned to the lighthouse on Home, and a tap opens them.
- **Icons** are drawn lines too. We don't use emoji or letters as icons.

## Pictures of the app

The large pictures are of the real app. `site/shoot-app.mjs` opens a build of the app, takes each picture in light and dark and saves it in `site/img/app`, and the page loads only the one of its theme. Take them again when a screen on them changes. A page may load 500 KB before anyone scrolls and 900 KB in all, and `pnpm site:check` measures this.

The laptop is always larger than the phone. What a visitor can use, such as a word card, a flashcard or an exercise, is code of the page. A few small screens are still drawn from a copy of the app's styles of 24 December 2026, in `site/src/app`.

## Motion

Everything is complete without motion. The beam of the lighthouse switches on once and the words take their place, and a card opens with the spring of the app. With reduced motion everything stands still.

## The App

The app takes this look through `apps/web/src/siteLook.css`: square corners, the sheet and tower colors, and Bricolage for page titles. Its own tokens, motion and rewards are in `docs/dev/design-system.md`.

**The App Rule.** In the app green is the success color next to amber, and progress shows as days in a row, week marks, stamps for passed checks, a weekly postcard and a ribbon on finished books. We use no XP, gems, leaderboards, mascots or confetti.
