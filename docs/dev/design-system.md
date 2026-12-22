# Design system: "Lamp amber"

Dark-first and focused, like reading under a lamp: warm charcoal, soft off-white ink, one honey-amber accent, and two state colors that carry meaning (sage green = known, apricot = to learn). The light theme is warm, slightly dimmed paper with its own color values. Text and accents are deliberately softer than pure white or black. The theme follows the system by default; the top-bar toggle cycles system / light / dark.

## Principles

1. **Reading first.** The text gets the space; bars and buttons stay small and muted.
2. **Quiet by default.** Information appears on demand: hover, click, inspector.
3. **Quiet rewards.** Progress is shown as plain charts and a few small marks: days in a row, a stamp for each passed check, a weekly postcard and a ribbon on finished books (see _Rewards and small moments_). We use no XP, gems, leaderboards, mascots or confetti.
4. **Keyboard-first and accessible.** WCAG AA contrast, visible focus, `prefers-reduced-motion` respected.
5. **One system everywhere.** Web, desktop and Android share the same tokens and components.

## Typography

All faces are self-hosted (no Google CDN, for privacy). Inter, Literata, Instrument Sans, JetBrains Mono and Atkinson Hyperlegible Next come from Fontsource; Bricolage Grotesque is a woff2 file in `apps/web/src/fonts`, loaded by `siteLook.css`.

| Role           | Face                                     | Size / leading            | Scripts                     |
| -------------- | ---------------------------------------- | ------------------------- | --------------------------- |
| Page titles    | **Bricolage Grotesque** (variable, 800)  | 44px (34 phone) / 0.95    | Latin only → Inter fallback |
| Other headings | **Instrument Sans** (variable, 600)      | 20–40px / 1.15, −0.012em  | Latin only → Inter fallback |
| UI             | **Inter** (variable, `tnum` for numbers) | 14–15px / 1.45 (16 phone) | Latin + Cyrillic            |
| Reading text   | **Literata** (variable serif)            | 19–20px / 1.7, max 44rem  | Latin + Cyrillic            |
| Data / mono    | **JetBrains Mono**                       | 13px                      | Latin + Cyrillic            |

- `--font-display` is `"Instrument Sans Variable", "Inter Variable", system-ui`. `--font-title` is Bricolage Grotesque, for page titles, the shelf titles on Read and the numbers in Today.
- Scale: 12 · 14 · 16 · 20 · 24 · 30 · 40. Headings never all caps except the tiny overline labels (`.k-overline`, 11px, +0.06em). Literata is **only** for Dutch reading text (the reader, excerpts, example sentences, chat bubbles) and text titles (covers, Continue reading). Single Dutch words in UI (chips, table lemmas) are Inter 500, never serif. The headword of the word details is Literata 600. See _Type roles_ below.

## Color tokens

CSS custom properties in `packages/ui/src/styles.css`, exposed to Tailwind v4 via `@theme`. `apps/web/src/siteLook.css` loads last and gives the app the look of the site: square corners, `--sheet` (a card's paper) and `--tower` (the brown of its rules). **No literal colors in components**: everything goes through these tokens (the only literals left are the token definitions themselves).

| Token           | Light                  | Dark               | Use                                       |
| --------------- | ---------------------- | ------------------ | ----------------------------------------- |
| `--bg`          | `#ece5d9`              | `#151210`          | page, sidebar                             |
| `--surface`     | `#f3ede3`              | `#1b1714`          | cards, panels, dialogs                    |
| `--surface-2`   | `#e5ddcf`              | `#221d19`          | hover, wells, tracks                      |
| `--ink`         | `#2e2721`              | `#d6cdbf`          | body text                                 |
| `--ink-muted`   | `#6e6457`              | `#958b7e`          | secondary text                            |
| `--line`        | `#ddd3c3`              | `#2b2520`          | borders, dividers                         |
| `--line-strong` | `#cbbfac`              | `#3a332c`          | emphasized borders                        |
| `--accent`      | `#8f5a1f`              | `#c99a5b`          | primary actions, links, focus             |
| `--accent-ink`  | `#f6f0e6`              | `#1a140e`          | text on an accent fill                    |
| `--accent-soft` | `#efe2cc`              | `#2f2519`          | active nav item, icon wells, accent chips |
| `--known`       | `#4a7a52`              | `#8fb18c`          | coverage bars and rings, known lines      |
| `--known-ink`   | `#3d6a45`              | `#8fb18c`          | "Known" text and chips                    |
| `--known-soft`  | `#e2e8d9`              | `#1f271e`          | Known chip fill                           |
| `--learn`       | `#b5643f`              | `#d4906f`          | to-learn underline                        |
| `--learn-ink`   | `#97492a`              | `#d99a7b`          | "To learn" text and chips                 |
| `--learn-soft`  | `#f1dccd`              | `#33231c`          | to-learn tint in the reader, chip fill    |
| `--success`     | `#3d6a45`              | `#8fb18c`          | right answers, next to amber              |
| `--danger`      | `#a83a31`              | `#e0877a`          | wrong, destructive                        |
| `--scrim`       | `rgb(35 29 23 / 0.36)` | `rgb(8 6 4 / 0.6)` | dialog and sheet backdrops                |

Contrast: every text pair is at least WCAG AA 4.5:1 (ink ≈ 11.8:1, muted ≈ 4.6–5.6:1, accent links ≈ 4.6–7.3:1). Non-text lines (to-learn underline, known bars) are at least 3:1 against the page. The `-ink` tokens exist because the line colors are too light for 14px text.

### Word states in the reader

| State                          | Treatment                                                                                                                  |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| to learn (planner `introduce`) | `--learn-soft` tint + a 2px `--learn` line that draws in once when the page appears                                        |
| new (in Gloss / budget views)  | `--learn-soft` tint + 1px `--learn` underline (text decoration, 3px offset)                                                |
| learning                       | dotted underline in a muted `--known`; opacity = 1 − recall (fades as you master it)                                       |
| known                          | no decoration in text; sage in chips, bars and rings                                                                       |
| ignored / proper noun          | no decoration, never highlighted                                                                                           |
| gloss                          | dotted `--accent` underline + the English in small type under the word                                                     |
| cloze                          | hairline blank sized to the word; focused blank gets an accent line                                                        |
| grammar (open mark / focus)    | a row of fine dots in `--state-grammar-line`, 0.26em below the text (under the word-state lines); see _Reader annotations_ |

Word states never use highlighter blocks. The accent is never a word state: it means "you can act here".

The learner's highlights are the one colored block. Each comes in one of five colors, set per reading theme on the reading surface only; the top bar, the panel and the word card keep the app theme. A highlight sits on its own layer under the words and never takes the word's background, so word states keep their rules and the text stays ink. Inside a highlight the to-learn tint gives way and its line stays. Grammar dots stay on top, and a tapped word's square sits above the highlights next to it, so it shows whole.

The five colors are `--hl-yellow`, `--hl-green`, `--hl-blue`, `--hl-pink` and `--hl-purple`. `styles.css` sets them for app light and dark, and `readingThemes.ts` sets them for Paper, Sepia and Night. On every set, ink on each color is at least 4.5:1, and the to-learn line, the learning dots and the grammar dots are at least 3:1 (`readingThemes.test.ts`). App light's green, pink and purple (`#c4e0b4`, `#f4ced8`, `#dcd3f4`) are one step greener than the mock's, which gave the to-learn line 2.998:1.

## Shape, depth, motion

- Spacing: the 8px scale in **Layout & composition** below.
- Corners are square. `styles.css` defines `--radius-control` 8px, `--radius-card` 14px and `--radius-chip` 999px, and `siteLook.css`, which loads last, sets all three to 0. Buttons, inputs, chips, covers, menus, the shell, Read, the shelves and the reader are square. The word sheet's top (16px), toggle chips, the phone tab bar's pill and badges, and dots stay round. Practice and the end of a text still set their own radii in `apps/web/src/index.css` (the lesson card and the practice box 14px, the next-text card 16px), and list rows (`.k-row`) keep a 6px hover.
- Hairlines (`--hairline`, ink at 9%) do the separation; `--line` is for control borders. Shadows only on popovers, dialogs (`--shadow-pop`) and hovered covers (`--shadow-lift`). Cards do not lift.
- Icons: **Lucide**, 1.5px stroke, 16/18/20px.

### Motion budget

CSS by default, `transform` and `opacity` (plus the SVG ring's dash offset and the inspector column's width). The normal range is 150–300 ms, through the tokens, never raw values: `--dur-fast` 150ms, `--dur` 200ms, `--dur-slow` 300ms, `--dur-fill` 700ms (rings and bars filling once), `--dur-pair` 180ms (side by side), `--dur-hold` 500ms (the line under a held word), `--ease-out` (cubic-bezier(0.23, 1, 0.32, 1)), `--ease-fill` (cubic-bezier(0.2, 0.7, 0.2, 1), for every `--dur-fill` animation), `--ease-in-out`, and three springs, `--spring-sheet`, `--spring-card` and `--spring-pop`, each with its time (`--spring-sheet-d` and so on). A spring token holds its `linear()` curve only inside `@supports (transition-timing-function: linear(0, 1))` in `styles.css`; outside it, as in WKWebView before Safari 17.2, the token is `--ease-out` and keeps its time. A rule writes `var(--spring-pop-d) var(--spring-pop)` once, never `linear()` itself. Code that animates with WAAPI reads the same values from `MOTION` in `packages/ui/src/motion.ts`. Nothing loops; the busy spinner, the loading skeleton and a play button's pulse while its sound plays are the only exceptions.

Two planned moments go past the range on purpose: the stamp press (0.6 s) and the weekly postcard (1,050 ms, a rise and a turn). Practice's answer feedback, the end of a lesson and the end of a text still use raw values (0.22–0.9 s). Practice's movement plays only when Settings → Your words → Practice → Movement is on.

Every moment has a reduced-motion version. Under `prefers-reduced-motion` the global rule in `styles.css` cuts every animation and transition to nothing, and each planned moment becomes a fade or an instant change. Elements marked `data-rm-fade` (dialogs, popovers, tooltips, menus, the More sheet, toasts) keep a short fade of at most `--dur` and never move. Smooth scrolls jump (`scrollBehavior()`).

Two libraries are allowed. NumberFlow (`@number-flow/react`, through `Count` in `packages/ui`) animates number changes, such as the count-up at the end of a lesson. It costs a 6 kB (gzip) chunk that loads with the screens that show a count. Motion (`motion`) may be tried for layout moves (the Today card, a book going to its shelf). Vaul and Sonner are not used: the word sheet and the Radix toast stay our own. An item that leaves a list uses WAAPI (`shell/listMotion.ts`), not Motion.

| Moment                         | Motion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Route change                   | a push: the old screen fades out (`--dur-fast`) and the new one fades in from 24px to the right (`--dur`); Back links (`shell/UpLink.tsx`), system Back and history back come from the left. Tabs, filters and searches change at once. Browsers without view-transition types just switch (`shell/viewTransition.ts`)                                                                                                                                                                                                                             |
| Tab bar                        | the tapped tab's pill grows from 60% wide and fades in (`--dur-fast`); the old tab's pill goes at once, and the content changes at once                                                                                                                                                                                                                                                                                                                                                                                                            |
| To-learn word in the reader    | the amber line draws in left to right, once, when the page appears                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Word state changes (inspector) | the state chip pops (scale .88 → 1), each state its own keyframe so a change restarts it                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Cover hover (Your texts)       | lifts 2px with a soft shadow (pointer devices only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Progress rings and bars        | fill once on mount (coverage bars and meters). The onboarding step bar and the computer's download bar grow by `scaleX` (`--dur-slow`; `--ease-out` for the steps, linear for the download)                                                                                                                                                                                                                                                                                                                                                        |
| Inspector tabs                 | the content slides 16px in from the side it comes from (`--dur`); the tabs stay                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Dialogs                        | fade + 6px rise in, fade out (`--dur-fast`). The command palette opens and closes at once                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Toasts                         | rise from the bottom edge (`--dur-slow`, a transition, so one arriving never restarts another); the others move up by FLIP; a toast leaves down the same way (`--dur`) and swipes down                                                                                                                                                                                                                                                                                                                                                             |
| More sheet                     | grows from the More tab (8px rise, .96 to 1) and fades out where it is (`--dur-fast`), by transitions, so a second tap turns it round                                                                                                                                                                                                                                                                                                                                                                                                              |
| Popovers, menus, tooltips      | scale-fade (.96 → 1) from the side they open on (`--dur-fast`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Inspector                      | from 900px its column widens (`--dur-slow`) and the content reflows; in Book pages it opens at once and its contents fade in (`--dur`); below 900px the bottom sheet rises on the sheet spring (`--spring-sheet-d`, 340 ms) and closes in `--dur` from where it is                                                                                                                                                                                                                                                                                 |
| Text covers, Words rows        | on the first visit of an app run only (`shell/firstVisit.ts`). Covers rise 6px and fade in at 0, 40, 70, 90 and 105 ms, the rest with the fifth (`--dur`); Words rows fade only (`--dur-fast`, 30 ms steps). After a filter, a sort or a search the list changes at once                                                                                                                                                                                                                                                                           |
| An item you act on             | a text you delete or take off a shelf, or a word that leaves the Words view you are in, fades and shrinks to .98 (`--dur-fast`), then the rest close up (`--dur`, `--ease-in-out`) and the change is saved; a change that fails puts it back. Under reduced motion it only fades. Filters and searches change the list at once                                                                                                                                                                                                                     |
| Counts                         | the lesson's "3 of 10", the words left in the card stack and the Progress numbers roll to their new number (`--dur-slow`, `--ease-out`; digits fade in `--dur-fast`), only when the number changes, never when the page opens. Not under reduced motion, and the lesson's count not with Movement off                                                                                                                                                                                                                                              |
| Buttons, toggle chips          | 1px press on `:active`; answer choices, tiles, pairs, Today tiles and onboarding choices too (down at once, back in `--dur-fast`). Rows and tabs tint with `--surface-2` and do not move. Hover shades and the arrow nudges need a mouse (`(hover: hover) and (pointer: fine)`); grammar marks, side-by-side words and cloze hints keep their focus, open or pinned state on touch                                                                                                                                                                 |
| Loading skeleton               | invisible for the first 150 ms (fast loads never flash), then a soft 1.2 s sweep while loading                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| A field with an error          | one 4px shake (`--dur-slow`, `--ease-in-out`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| A lesson step                  | the result band rises 16px as it fades in (`--dur`, `--ease-out`); the progress bar grows by `scaleX` (`--dur` on its own, `--dur-slow` in the lesson's top bar); the speaker pulses twice while the Dutch is said (`--dur-slow`, `--ease-in-out`). With Movement off nothing in the lesson moves                                                                                                                                                                                                                                                  |
| Review cards                   | the card follows the finger and tilts (the drag writes its transform, no render per move); let go, it flies off at the speed it was thrown (the distance left over that speed, `--dur-fast` to `--dur-slow`, `--ease-out`), or springs back (`--dur`). An answer button throws it in `--dur`; keys answer at once. The card after an answer rises from 8px, .96 and .6 opacity (`--dur`, by `translate` and `scale`, so a finger can take it while it rises). Under reduced motion the card still follows the finger, and the rest changes at once |
| Word stack                     | the card follows the finger by its own transform (no variables on the card). Past 96px or on a flick it flies off from where it was let go (`--dur`, `--ease-out`); a button throws it the same way, and → and ← answer at once. A second answer during a flight lands the card at once. Short of that it springs back (`--spring-card`). The next card rises from under it (`--dur-slow`, by `translate` and `scale`)                                                                                                                             |
| Tiles                          | a placed tile flies from its place in the pool and a tile taken back flies home, by FLIP (`--dur`, `--ease-out`); the tiles left in the sentence close the gap the same way. A tile tapped again mid-flight turns round from where it is. Not with Movement off                                                                                                                                                                                                                                                                                    |
| Pairs                          | a match draws its line (`--dur`, `--ease-out`), bounces (`--spring-pop`), and the done pair pops away (`--spring-pop`); a missed pair shakes once like a wrong choice                                                                                                                                                                                                                                                                                                                                                                              |
| Practice, right answer         | the tick pops and draws itself, the answer bounces and sparks rise from Continue. Continue stays still                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Practice, miss                 | a wrong choice shakes once from its 1px press (4, 4, 3 and 2 px, `--dur-slow`, `--ease-in-out`); the right answer rings, a soft × wobbles in, typed answers show their letters, tiles in the wrong place shake and glide into order                                                                                                                                                                                                                                                                                                                |
| End of a lesson, end of a text | the lesson's ring fills while its number counts up, with no sparks; the text's check draws itself                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

The reader stays calm: no decorative motion while reading, only the one-time to-learn line.

### Rewards and small moments

Decided for the Today and route redesign and not built yet.

- **Days in a row.** A day counts with one finished lesson of the chosen size or one text read to the end; starting a lesson does not count. One free day a week keeps the run. Today shows the last seven days as seven week marks, today last. Their look is still open.
- **Stamps.** A passed check (the optional test at a stop on the route) gets a stamp on Progress.
- **A weekly postcard.**
- **A ribbon on finished books**: amber, in place of the green line on the shelf.
- **Small moments.** The beam lights one segment when you come back from a lesson, the number at the end of a lesson counts up, and a saved word pulses.
- **Answers in a lesson.** A right answer gets the tick with a small burst of sparks, in green next to amber. A miss gets a short shake of the chosen answer and a kind highlight of the right one.
- **Where Progress opens.** The week marks and the route row on Today open Progress, and a computer also gets a sidebar link after Practice. The tab bar stays as it is.
- **The Progress calendar** marks done days in amber, not green.

## Logo

The **lighthouse**: a small tower whose beam is an `--accent` highlight bar, beside three lines of text in which one word is lit the same way. The reader does the same thing: it lights up the few words worth learning now.

- Component: `Logo` (mark + "vuurtoren" wordmark, Literata 500, as outlined paths) and `LogoMark` from `@app/ui`. `variant="mark"` for the mark alone. The tower and text lines use `currentColor` (`--ink`), the lantern, beam and lit word `--accent`; the plain text lines are `--ink` at 30% opacity.
- One 64 grid for every size (paths in `Logo.tsx`): lantern x 10–22, y 8–21; beam x 25–60, y 11.5–17.5; tower x 5.5–26.5, y 24–57 on a base at y 57–60.5; text lines at y 28, 37 and 46, the lit word x 44.5–60, y 36–41.5.
- Icons (favicon, PWA, desktop) put the mark on a `#f6f0e6` paper tile, which stays readable at 16px on light and dark tab bars.
- `ProgressRing` (12 o'clock, counter-clockwise, round caps) is for data, not branding: its fill is `--known`.

## Layout & composition

One set of rules for every screen, so the app reads as one product.

### Spacing

An 8px scale with one 4px half-step. Tokens on `:root`: `--s-1` 4 · `--s-2` 8 · `--s-3` 12 · `--s-4` 16 · `--s-5` 24 · `--s-6` 32 · `--s-7` 48 · `--s-8` 64. Use only these.

| Between                              | Space                                        |
| ------------------------------------ | -------------------------------------------- |
| label and its control, icon and text | 4–8                                          |
| items in a list row, chips in a row  | 8                                            |
| a section header and its content     | 16                                           |
| page header and the first section    | 32                                           |
| sections on a page                   | 48 (32 phone)                                |
| page padding                         | 32 top, 24 sides, 64 bottom (24/16/96 phone) |

### Grid and content widths

A 12-column grid, 24px gutters (16px on phones). Every page sits in one `.page` column whose width depends on the page type. All page types start on the left edge of the wide column, so headers line up across the app; only the right edge moves:

| Page type         | Width                   | Screens                                                                                    |
| ----------------- | ----------------------- | ------------------------------------------------------------------------------------------ |
| Dashboard / shelf | `--w-wide` 1200px       | Read, Courses                                                                              |
| List / form       | `--w-list` 960px        | Words, Review, Practice, Progress, Grammar, Talk, Settings, Add text, Words from this text |
| Reading           | `--w-read` 68ch (44rem) | Reader, Grammar topic prose column, onboarding, sign-in card                               |

Inside a page, split the grid only as 12, 8 + 4, 7 + 5 or 6 + 6. No rows with different splits stacked on one another without a section header between them. Below 900px everything is one column.

### Surfaces

A surface (`--surface` fill, hairline edge) only **groups interactive objects**: a dialog, the inspector, a popover, a cover, a form card that saves as one. Everything else (stats, explanations, steps, lists, settings rows) lives on the page with whitespace, type and hairline dividers. Never nest a surface inside a surface. Filled tints (`--accent-soft`, `--learn-soft`) are for state (selected, word to learn), not decoration.

### Page header (`PageHeader`)

Every top-level screen, Read included: h1 (Bricolage 800, 44px, 34 on phones), one muted line on what the page is for (max 62ch, left out where the title says enough), actions on the right (at most one primary, plus up to two secondary or ghost), and a 2px `--tower` rule under it. Sub-pages (Grammar topic, Words from this text, Check the text) use the same header with a back link above the title.

The top bar does not repeat the h1: its title fades in only once the h1 has scrolled out of view (the reader keeps its text title there).

### Disclosure (`.k-disclosure`)

Options and details that most people do not need every time sit behind a `<details>` with a chevron and a short muted summary of the current choice: "Practice options" (open on wide screens), Talk "Your own topic", Progress "By skill".

### Scrollbars

Thin and warm everywhere (`scrollbar-width: thin`, `--line-strong` thumb); tab strips scroll without a bar.

### Section header (`SectionHeader`)

h2 in Instrument Sans 600, 17px, ink; optional quiet link on the right (`.k-link`: accent text + 14px arrow). No caps overlines as section heads; `.k-overline` is only for tiny labels inside a component (inspector rows, cover kind).

### Lists

`.k-list`: rows separated by hairlines, no outer box, min row height 48px (56 with a hint line), 12px vertical padding, the row is the link with a chevron or arrow at the end. Tables (Words) follow the same look: hairline rows, 12px caps-free muted header.

### Buttons and links

- **Primary** (filled accent): one per view, for the thing most people came to do (Continue or Start reading in Today on Read, Start in Practice's lesson card, Apply on Words from this text). Add text on Read is secondary.
- **Secondary** (a 1.5px outline in `--ink`): other actions in the header or a form.
- **Ghost**: tools in rows (icons), cancel in dialogs next to a primary.
- **Quiet link** (`.k-link`): navigation to another place ("All words →"). One style everywhere.
- Destructive actions use `danger` only inside a confirming dialog.

### Chips

One shape: 22px tall, square, Inter 12.5px, a 1.5px edge. Tones: neutral, accent, known (sage), learn (apricot). Word chips (`.k-word-chip`, clickable Dutch words) are 32px tall, Inter 14px 500, with the article muted. Toggle chips (`.k-toggle`, Practice options) show selection with an accent-soft fill, accent edge and a check. Never a solid accent fill, which is the primary button.

### Type roles

| Role                      | Face / size                                                                                     |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| Page title                | Bricolage 800, 44 / 34 phone                                                                    |
| Section title             | Instrument Sans 600, 17                                                                         |
| Shelf titles on Read      | Bricolage 800, 28 / 24 phone                                                                    |
| Counts on Today           | Bricolage 800, 26                                                                               |
| Text title (covers, hero) | Literata 500, 15–32                                                                             |
| Reading text, excerpts    | Literata 400, 17–20                                                                             |
| UI, labels, chips, lemmas | Inter 400/500, 13–15                                                                            |
| Meta                      | Inter 13, `--ink-muted`                                                                         |
| Numbers                   | `.k-num`: Instrument Sans 600, tabular, 28 (stat) / 20 (inline stat); label below in 13px muted |

### Covers

`TextCover` is typographic: a flat tint by source kind (paste and AI: honey, web and photo: sage, PDF and course: apricot, talk: neutral) with a darker spine on the left, the source icon and kind at the top, the title in Literata at the bottom and the coverage as a thin sage line on the bottom edge (with the percentage when there is no meter next to it). Portrait 4:5 everywhere: the Your texts shelves and the Today strip. No generated patterns.

An **image cover** (a PDF's first page, the photo of an import, or the learner's own photo, cropped to 4:5 and stored as a 600px WebP) fills the frame; the kind shrinks to its icon on a small surface plate, and the title sits on a quiet surface band at the bottom (2 lines). Without an image the typographic cover stays.

### Empty, loading, error

- Empty: `EmptyState` left-aligned inside the section it replaces (icon 20px, one sentence, one action). Full-page empty only when the whole page is empty.
- Loading: skeletons in the shape of the content; no "Loading…" text except in buttons.
- Error: `ErrorNotice` (hairline box with danger edge, what happened, what to try).

### Icons

Lucide, 1.5 stroke: 16 in buttons and rows, 14 in quiet links and chips, 20 in empty states, 18 in nav. No filled icon wells except the nav active state.

## Components

In `@app/ui`, on Radix primitives (`@radix-ui/*`) and `cmdk`, restyled with the tokens: `Button` (primary / secondary / ghost), `Input`, `Textarea`, `Select`, `Slider` (the translations dial), `Tabs`, `Dialog`, `Popover`, `Tooltip`, `ToastProvider` (quiet, bottom-left), `CommandPalette` (⌘K), `Chip`, `Spinner`, `Skeleton`, `EmptyState`.

Domain components, also in `@app/ui`:

- `Reader` (the word states, blanks and grammar marks are inside it)
- `SideBySide`
- `WordInspector`
- `WordText` (Dutch words in running text, outside the reader)
- `WordStateChip`, `AnkiStatusChip`, `Lemma`
- `CoverageMeter`
- `ExerciseCard`, `ExerciseProgress`
- `TextCover`
- `AddToAnki`
- `Logo`, `LogoMark`, `ProgressRing`

The app's shell has `PageHeader`, `SectionHeader` and `ErrorNotice` (`apps/web/src/shell/`).

## Layout

```
┌──────────────┬───────────────────────────────────────────┬──────────────────┐
│ (k) vuurtoren│ Top bar (reader: title · % known · mode · Aa · …) · ⌘K · ◐ │ Inspector │
│ Read         │                                           │  (slides in)     │
│ Words     24 │      page content / reading column        │                  │
│ Practice   6 │                                           │                  │
│ ──────────── │                                           │                  │
│ Grammar      │                                           │                  │
│ Exam         │                                           │                  │
│ Courses      │                                           │                  │
│ Talk         │                                           │                  │
│ Support      │                                           │                  │
│ Send feedback│                                           │                  │
│ ⚙ Settings   │                                           │                  │
└──────────────┴───────────────────────────────────────────┴──────────────────┘
```

- **Three places.** Navigation is built around **Read** (`/`, the landing page), **Words** (everything about vocabulary) and **Practice**. Read is marked on the rail for `/`, the reader and Add text; Words for `/words`, `/words/all` and `/review`; Practice for `/practice` and `/progress`, since Progress is opened from Practice (or More). Words carries the cards due in Review, in native mode only; Practice carries the exercises due. A hairline divider, then the quieter places: Grammar, Exam, Courses and Talk (only once an AI provider is set up). Support, Send feedback and Settings sit at the bottom.
- Old addresses keep working: `/home` and `/library` lead to Read, `/converse` to Talk.
- ⌘K / Ctrl+K: Actions (Add text, Start practice), Words (two letters or more; opens the word in Words with the inspector), Go to (every page) and Texts.
- The rail collapses to icons below 1200px; the inspector becomes a bottom sheet below 900px.
- The inspector is closed by default and takes no space. From 900px it is a column of the layout, not a layer: choosing a word opens it beside the content (its width animates), and the content, `min-width: 0`, takes what the sidebar and the panel leave, so the reader and side by side reflow and nothing sits under the panel. Esc or × closes it and the focus returns to the word.
- Below 700px a bottom tab bar replaces the rail: **Read · Words · Practice · More**. Words opens on its home: the day's cards and your level. More opens a sheet with Grammar, Exam, Courses, Talk, Progress, Settings, Support, Feedback (with a feedback key), Show the tour and the theme (the top bar has no theme button on phones). Tabs are 56px tall, a 24px icon over a 12px label; the current tab is amber with an `--accent-soft` pill behind the icon. The bar sits 8px above the bottom safe area (`--tabbar-h`).
- **Safe areas** (edge to edge on phones): `--safe-top/right/bottom/left` are the larger of `env(safe-area-inset-*)` and the insets the Android app passes in. The top bar sits below `--safe-top`; the tab bar, sheets and toasts above `--safe-bottom`.
- **Word sheet** (below 900px): it opens as a small **peek**, about 28–32% of the screen, measured from its content into `--sheet-peek`. The peek holds the grab handle, the word with its article and the play button, the short meaning on one line, and two buttons side by side, 48px tall: **Add to my words · I know it**, or **Learn <word> · I know it** for a word with a card. The peek ends `--safe-bottom` plus 16px above the screen's bottom, so the buttons never sit on the gesture line. The sheet covers the tab bar while it is open, and the close button sits in its top corner. Everything else (the state, all meanings, decks, the sentence, your card, its reviews, grammar) is the **expanded** state. A drag up or a tap on the handle shows it (it fades in as the sheet rises), a drag down goes back to the peek, another drag down closes, and so does a tap outside. It moves by transform only, on the sheet spring, and there is no motion under reduced motion. Wider screens keep the side panel with everything in one column.
- **Reading mode on phones**: one button in the reader bar ("Gloss ▾") opens the four modes, each with one line on what it does; from 700px the segmented control.

## Screens

- **Read** (`/`, the first screen): the old Home and Library in one page. The page header ("Read", one line, Add text as a secondary button), then:
  1. **Today**: the text to continue on a sheet with a double `--tower` rule (small cover, Literata title, the minutes left, the page's one primary button, Continue or Start reading); without one, a story at the learner's level ("A story at your level · about A2", Start reading). With it, two tiles between hairlines: the cards due today (→ Review, only when Vuurtoren keeps the cards) and the exercises due today (→ Practice). A tile with nothing due shows a check. Without a language profile a "Finish setting up" bar sits above it. The tiles sit under the text, and beside it from 1100px.
  2. **The day's story and news**: the newest story at the learner's level and "News in easy Dutch", with the days before under "Earlier days". Only for Dutch, and not when it is switched off.
  3. **Stories for you**: the bundled graded stories. The learner's level comes first ("A1 · Start here", else "A2 · Your level") as one row of covers that scrolls sideways; the other levels fold into an "Other levels" disclosure. Under each cover: its level ("about A2"), and "In your texts" once opened.
  4. **Your texts**: a bookshelf. Rows of covers that scroll sideways (snap, a hairline "shelf board" under each row, no boxes): Reading now, the learner's own shelves, To read, Finished. Where a text came from is a filter on All texts (Source: Course books, AI stories, Web, Photos & PDFs, Talk, Pasted), not more shelves, so a text appears at most twice. Under each cover one quiet line: the minutes left / Finished / words, and "% known". Covers are links (middle-click opens a new tab). A "…" on each cover (on hover or focus with a pointer, always on touch) opens Open, Words from this text, Open its course unit (course texts), Edit details, Change cover, Move to, Remove from the shelf, Delete. A row of chips on top shows all shelves or one, with New shelf. The search icon at its end opens the toolbar: Shelves / All texts (segmented), Search, Sort (recent, title, coverage), Source (All texts only), Select (multi-select with a floating bar). Keyboard: one tab stop per row, arrow keys / Home / End inside it. Desktop: drag covers onto one of your shelves. Phones: rows stack, 128px covers, rows bleed to the screen edge. Empty: "No texts of your own yet", pointing at the stories above and Add text.
- **Words** (`/words`). On a phone its home (`WordsHome`) shows the day's cards ("24 cards", "18 to repeat · 6 new", Start; when they are done, "Cards done" with Continue with new words and Continue with learning words; with Anki, one line that the cards are in Anki) and the level ring (the band, "640 of 1,000 words", opening Check your level). On a computer window from 1100px `/words` opens the list, with Today, Levels and From your texts in a column beside it. The sub-pages (the cards, the list, Progress) share one strip on top (`WordsRoom`): the way back (to Words, or to Practice when Progress was opened from there) and where the learner stands ("A1 · 312 of 500 known · 48 learning", a link to the list grouped by level). Then each page's own header.
- **Your words as cards** (`/words/all`, the default; `layout=cards`), headed "Check your level": a stack, one word card at a time (the word with its article in the display face, the short meaning, the sentence it came from with the word marked, play), the next card peeking under it. Chips on top choose the words: **Met while reading** (the default), **Learning**, **New**, the levels (**A1 · 1–500** … **B2 · 4501–5000**); a search icon opens the list with its search field. **Swipe right** (or →, or the **I know it →** button) gives the word the same known schedule as the word sheet's I know it, an Anki-compatible mature review state. **Swipe left** (or ←, or **← Keep learning**) is Learn next. A new card goes to the front of the new queue, a word without a card is added first, and a word already being learned just goes by. A tap (or Enter) opens the word sheet. The card follows the finger with a slight rotation and an "I know it" or "Keep learning" stamp. It springs away past 96px or on a quick flick (28px at 0.45 px/ms, as in Review), or back otherwise, and under reduced motion it just changes. Each answer waits five seconds behind a small **Undo** toast (above the tab bar) before it is saved, and the next answer or leaving the page saves it at once. The two 48px buttons carry the arrow of their swipe (lucide ArrowLeft before Keep learning, ArrowRight after I know it, 16px, the button's text color, `aria-hidden`), and no help line explains the swipe. The page fits the screen on every width: the card takes the room between the chips and the buttons (at least 300px where the screen has it, 200px on a phone, never under 120px) and a long card scrolls inside itself, so the buttons and the count stay above the tab bar or the screen's edge. A **Cards · List** toggle in the header switches to the list; a list filter in the URL (state, source, level, group, search) or `layout=list` opens the list.
- **Your words as a list** (`/words/all?layout=list`, computers only; the phone shows the cards): state / source / search filters live in the URL with removable chips; rows open the shared inspector; a selection goes to your words (or Anki), Practice or Talk. In native mode a **Due** view lists the words due now, each with a quiet "due 3 days ago" after its state. **Levels:** a Level filter (in the URL, with its chip) narrows the list to one level ("A1 · 1–500" …) or to Other words, and **Group by level** (a toggle next to Columns) splits the table with a header row per level: the level name in 600 weight, a muted "312 of 500 known · 48 learning" (tabular figures) and a thin known-color bar (the coverage meter's track, at most 240px). Grouping is on by default once the starter decks exist (`group=none` turns it off, `group=level` turns it on without them). Words outside the starter list come last under Other words. A native learner without the starter decks sees one muted line above a grouped table: "Add the common-word levels in Settings → Your words". Clear filters keeps the grouping.
- **Review** (`/review`, native mode, opened from Words): one card at a time, Show answer, then Again / Hard / Good / Easy with the next interval on each (keys 1–4, Space) or a swipe (left Again, right Good, up Easy, down Hard; the card's edge takes the answer's color while it is dragged), Undo (Z). Each answer button carries the arrow of its swipe in the answer's color, as on the Words cards: ← Again, ↓ Hard, Good →, ↑ Easy (16px lucide arrows, `aria-hidden`), with no help line. The card takes the room between the top row and the answers on every width and a long card scrolls inside itself, so the answers stay on screen (a screen too short for a 240px card scrolls as a whole). On a phone the answer bar sticks to the bottom with the page's background. Nothing due: "Nothing due" with the way back as the primary, then Continue with new words and Continue with learning words.
- **Progress** (`/progress`, opened from Practice or More): the numbers (estimated vocabulary once there is a record, known, learning, new, and "Words you know in your texts", the length-weighted coverage of the learner's texts), then This week, then calm charts: reviews, exercises and pages read per week over 12 weeks (thin `--known` bars, this week full strength), and the known words over 12 weeks (a 2px `--known` line, faint area, last value labeled) once 20 words are known. Then Practice with "By skill" in a disclosure. Times are relative ("synced 1 hour ago").
- **Sign-in**: a small landing: the mark, the wordmark, one sentence on what Vuurtoren does, then the form.
- **Onboarding** (`/welcome`): a short start before reading. The first screen asks "Do you use Anki?" under the welcome text, with Yes and No as the answer buttons.
  - **No** is the default path. Vuurtoren keeps the cards (the profile is saved with the default decks at once) → "You start with the 500 most common words" (they come to Words as cards, 10 new ones a day; Next) → "Your first story is ready". There **Start reading** opens the story at the learner's level, "Add my own text" opens Add text, and under Optional, "Try a lesson" and "Check your level" (up to 20 words, then "You know about N words" and Start reading) lead back to the story.
  - **Yes**, on a computer: "Your Anki cards" (Move them into Vuurtoren, or keep using Anki) → Connect Anki → Decks Vuurtoren reads → Where new words go → the import (then "You know about N words" from the reviews) or a placement check → the first story. On a phone, Yes goes straight to Vuurtoren's own cards: the decks come in as an `.apkg` file, because AnkiConnect needs a computer.
  - On a phone, **Connect your phone** ("Your phone needs a computer or a server to read new texts": scan the code, or type a link or address; "Not now" goes on without) comes after "Do you use Anki?".
  - A back arrow and "Step N of M" sit on top, the primary button on the right under the step. A stepper of three fixed parts (Getting started, Your words, Start reading) never changes length. Leaving the app keeps the step: the welcome cannot be skipped.
  - After Start reading, a **walkthrough** of ten short steps runs once: in the story, Tap a word, Word details, The sentence and its grammar, Aa, Four ways to read, Gloss and Side by side; then Read, Words and Practice. It is skippable, Esc or Android Back ends it, and Settings → Reading or the More sheet shows it again.
  - While a step shows, a transparent scrim takes every tap outside the bubble, so nothing under it reacts. Only the "Tap a word" step leaves its word open, and a tap there opens the word and goes on. The bubble sits above sheets, dialogs and popovers (below toasts) and stays inside the safe areas: its text scrolls, and Next and "Skip the tour" stay. Next, Done and "Skip the tour" are its only buttons.
  - The tour has a known start. Wherever it begins, the reader steps open the current story themselves, a target off screen is scrolled into view, and the focus moves to each step.
- **Add text** (`/import`, the one way in, labeled "Add text" everywhere): tabs Paste · Web link · PDF · Photo (with OCR) · Write with AI (with an AI provider); the form's button is "Add text". A grammar topic or a unit links to Write a story with its preset. The OCR check shows Cancel and Add text; Edit the whole text, Accept all suggestions, Skip review and, while no headings show, Mark headings are in "…". A scan's headings sit under the word to check, directly above its text, each with Not a heading; Mark headings puts a Heading toggle chip before each paragraph but a caption's, footnote's or side text's (unpressed it has a dashed edge, muted ink and a plus). The blocks left out of a page sit under that page's text, struck out, with why they were left out and Bring back. A caption, footnote or side text, and a block brought back, has the same row above it in the text: why, in muted 13px, and Leave out (or Bring back) at the right. While Edit the whole text is open, the bar's actions and the screen's own "…" items (Accept all suggestions, Skip review) are hidden. On a touch screen these controls take 44px. With careful mode the AI's changes are already in the text when the check opens. A changed word has a solid accent line under it, where a word to check has a dotted one. An undone change shows the old words with a dashed hairline. The words the AI added that we did not read get the apricot tint and line, and a block it left out is struck. The chosen change shows in place of the chosen word, with what we read before, Accept and Undo (Leave out and Bring back for a block it left out). One word is chosen at a time. A page the AI read again shows our reading beside the AI's until one is picked; in the AI's reading a word that stands for one of ours has the accent line and a word with no counterpart the apricot mark. Accept all AI changes sits beside Cancel, and Add text waits until no change is pending.
- **Reader:** read / cloze / gloss / side-by-side modes; the end of a text shows a calm completion panel (new words met, in your words or in Anki, still to sort) leading to Words from this text, Practice these words, Talk about this text and Next text.
- **Practice:** one lesson card on top, its primary **Start** ("Start · N new" when only new words wait); the other lessons under Also; skills, length and AI sentences in "Practice options". One exercise per screen; keys 1–9, Enter, Space, Esc. The summary and the end of a text share one flat pattern: numbers between hairlines, one primary, the next steps as a hairline list.
- **Course unit:** a back link to the course, one primary "Continue the unit" (its first text in the reader, else the exercises) and a "…" with Talk and Write a story. Tabs: Read · Exercises · Words · Grammar. The unit's card actions (Learn next, Add N words) sit in Words; its words open the inspector there. A book exercise has one "Check answers"; Fix answer is in each item's "…".
- **One inspector:** every Dutch word opens the same inspector, wherever it is: the reader, Words, Talk messages and new words, Practice feedback and summary, and a unit's words. Outside the reader, words in running text use the reader's token style with one tab stop per text. Its actions read the same everywhere: **Add to my words** (Add to Anki with Anki), **I know it**, and **Stop ignoring** on a word ignored earlier; after Add the panel shows "Your card" at once.
- **Inspector, your reviews** (native mode): under the card's status, a quiet "Your reviews" list with hairline rows: day, answer (Again in the danger color) and the interval it gave.
- **Talk** (`/talk`, with an AI provider): starts from a short list (the text you are reading, your words to learn, everyday life), your own topic behind a disclosure, earlier conversations beside it; then chat with coverage chips, inline corrections and new-word chips.
- **Grammar:** topics with "seen in your texts" examples.
- **Settings:** five sections with a sub-nav (a list on phones), each heading and each switch with one plain line under it: **Your words** (Anki's connection first when Anki runs the reviews; where your cards live, Common words, new words a day per deck, review days, import and export a deck file, "Tuned to you"), **Reading** (help while reading, new words per 150 words, English under sentences, fill-in blanks, the meaning above blanks, grammar marks, the voice and its speed), **Your devices** (sync), **AI (optional)** and **Data** (backup and restore, the account on a server, and Advanced folded away: addresses, server status, install the app). Old links (`language`, `sync`, `account`, `advanced`) open the new section. Changes save themselves with a quiet "Saved" note; the theme is only in the top bar.
- **Page header:** every top-level screen opens with the same header: title (h1), one line on what the page is for, the primary action on the right.

## Voice & copy

Plain and kind. "You know 96% of this text." No exclamation marks or cheerleading. Write for a new learner: short words, no jargon (say "your cards", "the words you know"), and in native mode never mention Anki except where the learner chooses it. One name for one thing: Read, Your texts, Stories for you, Your words, Add to my words, I know it, Review.

## Reader annotations and reading comforts

- **Word states and grammar marks.** Word states draw at the baseline (to-learn line, learning dots, new/gloss underlines). Grammar draws a dotted row below them (`.k-tok--spot`), so both can sit on one word and still read apart without color.
- **Margin marks** (`.k-gmark`): a 2px hairline beside the line where a sentence worth noticing has its first word, `--state-grammar-line` at 50% (full on hover, focus or open). At most one per two sentences, never neighbors, never for very common topics (V2, de/het, plurals, perfect…). Tapping one underlines that sentence's hits and opens a popover under that line.
- **One slim reader bar** (the top bar on the reader route): the text title (UI font, muted), then Read | Cloze | Gloss | Side by side ("Side" below 900px), Focus mode, **Aa**, **…** and the way back; ⌘K and the theme stay at the end. The share of the text known and the words to learn on the page are at the top of the "…" menu. On a phone the bar is the way back, the title, the mode button, **Aa** and **…**. No second toolbar, no coverage bar or colored chip.
- **Footer**: in Book, a thin scrub bar and one line with the page ("2 of 11") and the minutes not read yet. A swipe, a tap on either side of the page or ← → turns the page, and a tap in the middle of the page hides and shows the bars. In Scroll, the text scrolls and ← → move it by one screen. One line shows the share of the text before the first word on screen and the minutes not read yet ("You are at 11% of the text · 2 min left"). A tap on the text away from a word hides and shows the bars.
- **"…" menu**: Show grammar (the picker opens in the same popover), Focus mode, Show answers (opens the blanks on screen), Simplify this part (with an AI provider), Words from this text, Edit details, Mark as not read (once the text has progress), Keyboard shortcuts (also "?").
- **Show grammar**: one topic at a time, picked from the "…" menu; while active a removable chip sits in the bar ("Passive · 4 ‹ › ×", the hits on screen; under the bar on phones); Esc clears.
- **Cloze chrome**: a blank's hint button appears only on the focused blank; scores only in the completion panel.
- **"Aa" popover**: first the current mode's reading help (Gloss: Translations dial from Fewer to More, at least two translations a page unless it is off, and Blanks; Cloze: meaning above blanks; all: New words to learn per 150 words and grammar marks), then text size (5 steps, also Ctrl/Cmd + / −), line spacing, margins (narrow, normal, wide), font (Literata, Inter, Atkinson Hyperlegible Next) and reading theme (app, paper, sepia, night), then Pages: Book or Scroll. Book shows Page turn and Two pages side by side, and Scroll shows Fade the other paragraphs. Both modes show Justify, and they show Volume keys turn pages (Book) or Volume keys scroll the text (Scroll) when the phone has volume keys. Per device (localStorage). Reading themes are token sets (`readingThemes.ts` in @app/ui) set inline on the reader page; every mark stays ≥ 3:1 on each.
- **Focus mode** (F, Esc to leave): the reader fills the screen, and the sidebar, the notices and the top bar (the reader bar) are hidden. Back to library and Leave focus mode sit in the top right corner at 60% opacity (full on hover or focus). The line at the foot stays. It works the same in Book and in Scroll.
- **Selection and highlight bars** (`.sel-bar`, an `AnchoredPopover` with a `--line` edge, in the reading theme): a hold on a word selects it and opens the selection bar: five colors, **Note** and **Translate**, one row on a computer (440px wide), the colors on a row of their own on a phone (360px, 44px swatches). A hold on a highlight opens its bar: the colors (its own pressed), **Note** or **Edit note**, and Remove, an icon alone 44px wide. A highlight is one box per line in `--hl-yellow` … `--hl-purple` under the words. A bar opens above the words when it fits there with its note's pane, else under them, and keeps that side while it is open. Its row stays next to the words.
- **Note pane and note** (`NotePop`): a `.k-textarea` ("Write a note") with **Cancel** and **Save**, and on a highlight's bar the note as typed (plain text, up to 200px, then it scrolls). Both sit on the far side of the row from the words, so the row never moves when one takes the other's place. With the pane open the bar is no taller than the room on its side (`--bar-room`).
- **Note mark** (`.note-mark`): Lucide sticky-note in `--accent`, right after the highlight's last character (after its full stop), raised like a footnote mark into the gap between the line above's tails and the line's tallest letters. It is 8 to 12px, as large as that gap allows, with a stroke that stays 1.5 at 12px. Its button ("Open the note at …") is that gap's height and 24px wide, so it never takes a tap from a letter. It stays on the screen and inside its column and page; two marks on one line keep apart.
- **Contents panel**: a column on the left on a computer, a sheet on a phone, with the search field on top and two tabs (`Tabs`). **Contents** lists the headings, "You are here" and the bookmarks under their heading. **Highlights** (its count in the tab) has a count line, then the highlights in text order under 12px headings: the quote in its color, and a pencil with the note. A row jumps to its words; highlights the text no longer has come last. On a phone the sheet ends above the keyboard: it takes the visual viewport's height and sits on the keyboard (`--contents-vv-h`, `--contents-kb`), while it is open and until it has slid down.
- **Search in Contents** (`SearchBox.tsx`): a `.k-input` with a Clear button. From two characters on, the results take the tabs' place: a count line, then the results under their headings, each a snippet of its paragraph with the match in a `<mark>` and "Page N" in Book. One hidden status in the panel reads the count out. In the text every match has a 2px `--accent` line under its words (`.hl-box[data-c="found"]`, no fill), and the one jumped to an `--accent` fill at 34% with a 1.5px edge (`data-c="match"`) until the next tap. Over a highlight both keep only their line. Both are drawn on the highlight layer; the matched words take `data-found`, so a to-learn fill gives way, as under a highlight. On a computer the lines go while Contents is closed.
- **Fade the other paragraphs** (Scroll only, off by default): the other paragraphs fade to 28% opacity (opacity transition only, none under reduced motion). The paragraph that stays clear follows the middle of the screen as the text scrolls, and moves to the paragraph of a word that is selected or has the keyboard focus.

## Side by side

A reading mode for meaning and word order (`SideBySide` in @app/ui).

- **Rows.** Each sentence is one row; paragraphs keep their gaps. When the reader has at least 640px (a container query on `.k-sbs-box`, so the sidebar and the word panel count) the Dutch stands left in the reading face and the English right in the UI face, muted, at 0.8× the text size, so both columns line up sentence by sentence. Narrower, and always in Book pages, where a page is narrower than that, the English sits under its Dutch sentence (interlinear), smaller.
- **Pairs.** Hovering, focusing or clicking a word lights up its partners on the other side: an amber fill (`--pair-active-bg`, the accent mixed into the page) with a 2px accent underline. Both parts of a split separable verb light up together. Clicking a Dutch word also opens the word inspector and keeps its pair lit; tapping an English word keeps its pair lit until the next tap. Hover is for a mouse only: on a phone the tapped pair stays lit while the page scrolls under the word sheet. Words are real buttons named with their partner ("bel (English: call)"); ← → move along a side, ↑ ↓ jump to the partner.
- **English visibility** (Aa menu, per device): Always (the default), Hard sentences (below 85% known) or Tap to show, which puts a quiet "Show English" link in place of each English.
- **Structure view.** A ⇄ button in the left margin of each row (with a mouse it is faint until the row is pointed at), or Alt-click on a word. Every pair gets its own soft color on both sides, and a note under the row names the word-order pattern ("Verb at the end. After «Omdat» …"), with an edge in `--state-grammar-line`. The active pair adds an accent outline, so color is never the only cue.
- **Pair palette.** Nine hues, `--pair-hue-1` … `--pair-hue-9` (amber, blue, green, rose, violet, teal, yellow, brown, slate), each with a light and a dark value. `.k-sbs` mixes them into the page color at different strengths (24–48%) as `--pair-1` … `--pair-9`, so they follow reading themes and also differ in lightness. Text on them is `--ink`.
- **Motion.** The English fades in (`--dur-slow`); pairs light up over `--dur-pair` (180ms). Both are off under prefers-reduced-motion.
