# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

The website (`site/`, vuurtoren.app) is plain static HTML, CSS and JS that our own Node scripts build from `site/src/` and `docs/`, and Cloudflare Pages publishes the built files from `main`.

## Users

Adults learning Dutch, roughly A1 to B2, often living in the Netherlands; some are working towards the A2 exam with a course book, some already review flashcards in Anki. They come to the site to see whether learning by reading with Vuurtoren fits them, then download it or try it in the browser. Many arrive on a phone.

## Product Purpose

Vuurtoren helps you learn Dutch by reading. It translates the new words in any text, helps you learn them and explains the grammar as you read. Success: a learner reads real Dutch at their level and keeps the words they met.

## Positioning

Reading comes first. Real Dutch texts (bundled stories or your own: web pages, PDFs, photos of pages, course book units) shown at your level, with new words translated in their sentence, grammar shown in the text, and flashcards made from what you read and scheduled with FSRS. Free, open source, local-first, and it works with Anki or on its own.

## Operating Context

- Desktop app (Windows, macOS, Linux), Android app, iPhone from Safari's Home Screen, and a web app at app.vuurtoren.app.
- The computer (or the user's own server) prepares texts; the phone reads what was prepared, offline. Paid encrypted sync is planned.
- Reading modes: Read, Gloss, Cloze, Side by side. Practice exercises, 63 grammar topics A1 to C1, a ready deck of about 5000 frequent words, 35 prewritten stories, optional bring-your-own AI.

## Capabilities and Constraints

- Beta. Facts on the site must match the code; never invent features, numbers, users or quotes.
- Pages: Home (`index.html`), Desktop, Phone, How it works, About, plus generated docs (`site/docs`, from `docs/` via `build-docs.mjs`).
- Must read and work well on phones as well as desktop.

## Brand Commitments

- Name: Vuurtoren (Dutch for lighthouse: vuur, fire, on a toren, a tower). The name and the lighthouse logo/favicon stay; the rest of the look may be replaced.
- Every word on the site is written by Pavlo. Design work never rewrites, adds or removes copy; any copy change is proposed as a list for Pavlo to write and verify by hand. Locked lines live in `.plan/site-copy.md`.
- Voice: plain, personal, first person where it speaks; no marketing rhythm, no slogans.
- Decision (1 Dec 2026): the small labels above headings are dropped.

## Evidence on Hand

- The app itself (`apps/web`) for real screenshots and live demos; the story "De vuurtoren van Texel" is used in every demo.
- Research citations on Home and How it works (Cepeda 2006, Ye 2022, Su 2023, FSRS-6, e-ANS, Taaladvies, Elo).
- No testimonials, user counts or press exist; do not fabricate them.

## Product Principles

1. Show the reading, don't describe it.
2. Each feature is explained once, on Home; device pages add only what differs.
3. True and concrete over persuasive.
4. The learner owns their data and their words.
