# Architecture

When you add a text, the app saves the import in its event log. It then asks the language server
to find the words and grammar so it can show them in the reader. The sections below explain
which parts of the code do that work and how the prepared text gets to your other devices.
For the rules that pick words and schedule practice, see [Algorithms](algorithms.md).

## Packages

The code is split into packages and apps. Dependencies point down the table, and nothing in
`packages/` imports from `apps/`.

| Package               | Owns                                                                                                                                                                                                                                                                                                                       | Depends on                            |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `packages/core`       | Pure domain logic: learner model and evidence, token matching, reading planner and staircase (the rule that adjusts difficulty, algorithms 4.6), practice engine and FSRS, the native scheduler (FSRS-6, replay, card templates, training data), courses, language profile and its mode, the `InspectorEntry` DTO. No I/O. | —                                     |
| `packages/content`    | Grammar topics and exam content (Markdown, generated and validated at build).                                                                                                                                                                                                                                              | —                                     |
| `packages/db`         | The append-only event log, projections (native cards included) and the `VuurtorenRepository` API; drivers for browser SQLite (OPFS worker), Node and the desktop app's file; sync (`sync/`: encryption, the sync engine, the store interface).                                                                             | core                                  |
| `packages/anki`       | AnkiConnect client, deck detection, snapshots, package files (.apkg, .colpkg) and decks read through AnkiConnect turned into native cards, and the one command layer for word actions in both modes (add, study first, mark known).                                                                                        | core                                  |
| `packages/nlp-client` | HTTP client of `server/nlp` and the cached practice-data source.                                                                                                                                                                                                                                                           | —                                     |
| `packages/ai`         | Bring-your-own-key providers, prompts, story / sentence / exam generators and their checks, the per-device key store.                                                                                                                                                                                                      | core                                  |
| `packages/ui`         | Design-system components (reader, word inspector, cards, controls). Renders DTOs from core; no services.                                                                                                                                                                                                                   | core                                  |
| `packages/mcp-tools`  | The MCP tools of `apps/mcp`.                                                                                                                                                                                                                                                                                               | core, content, db, ai                 |
| `apps/web`            | The React PWA.                                                                                                                                                                                                                                                                                                             | all of the above                      |
| `apps/desktop`        | Tauri v2 app for computers and Android: local SQLite file, sync requests, key store; on a computer also the bundled language server, Anki bridge, sync folders, updater.                                                                                                                                                   | (loads apps/web)                      |
| `apps/mcp`            | stdio MCP server on the desktop app's data file.                                                                                                                                                                                                                                                                           | mcp-tools, core, db, anki, nlp-client |
| `server/api`          | A Vuurtoren server: sign-in, sync tokens, encrypted sync files (`/api/sync`) and the sign-in check for the language server (`/nlp/`).                                                                                                                                                                                      | —                                     |
| `server/news`         | The daily news job: reads two RSS feeds and writes the day's easy Dutch news texts, with a numbers check (`checks.ts`) before the fact check.                                                                                                                                                                              | core, ai                              |
| `server/feedback`     | Cloudflare Worker behind the app's feedback button (`server/feedback/README.md`).                                                                                                                                                                                                                                          | —                                     |
| `server/nlp`          | Python language server: analysis (spaCy, and SyntaxDot for the sentence structure where it runs), dictionary, forms, sentences, grammar detectors, OCR (RapidOCR), translation.                                                                                                                                            | —                                     |

Content that is data, not code, lives in `content/` under CC BY-SA 4.0 (`content/LICENSE`). The
first part is `content/starter/nl-5000.json`, about 5000 of the most common Dutch words (4,930),
each with a gloss and an example sentence. It is built by `server/nlp/scripts/build_starter.py`
and committed. The web app imports it as a chunk of its own
(`apps/web/src/services/starterWords.ts`), which is loaded on first use and precached by the
service worker, so the starter decks work offline in the browser and in the desktop app.

The second part is the graded stories (A1–B2) in `content/stories/<level>/<slug>.md`. Each file
has front matter, and then each Dutch sentence on its own line, followed by its English on a `> `
line. `server/nlp/scripts/check_stories.py` checks each story against its level: its length, its
share of words within the level's part of the starter list, its sentence length, and one English
line per sentence. With `--write` it bundles the stories, with their spaCy analysis, into
`content/stories/stories.json`. The web app imports the bundle as a chunk of its own
(`apps/web/src/services/stories.ts`), precached like the starter list.

The Stories for you shelf on Library computes how much of each story the learner knows (coverage,
[algorithms 4.3](algorithms.md#43-coverage)) from the bundled
analysis (`classifyTokens` and `coverageOf`, the reader's rule), and puts the learner's level
first. Opening a story adds it to Your texts once, as a normal text (source ref `story:<slug>`)
with that analysis, so it reads at once and offline. Side by side uses the story's English instead
of machine translation. The language server only pairs its words, and without the server the
English shows alone. How to add a story is in `content/stories/README.md`.

## apps/web

```
src/
  start.ts            the page's script: loads main.tsx when the loading screen has drawn its lines
  main.tsx            boot: demo / desktop app / browser -> AppServices
  router.tsx          routes (lazy screens)
  shell/              app shell, degraded indicator, start screens, auto sync
  screens/            one folder per area where it has several files:
    courses/ exam/ grammar/ import/ intro/ lesson/ library/ ocr/ onboarding/ practice/
    progress/ reader/ review/ route/ settings/ today/ wordcard/ words/
    today/Today: the first screen (the day's lesson, the text to continue, the coast)
    Library (Stories for you, Your texts), Import, ReaderPage, Practice, Converse (Talk), ...
    words/WordsPage: Words (the goal, Review, Sort new words, the list, the word's card)
    words/SortWords: Sort new words, one card at a time
    words/levelData: the counts of the levels
    words/rowSentence: the sentence of a row and where its word stands
    words/useFieldCard: a word of the picture of the 5,000 words, with its actions
  services/           everything the screens call (AppServices), see below
  storage/            tab lock, local.ts (localStorage helpers)
  desktop/            the app's bridge, setup, data file and lock screens
  platform/           what each device can do: browser, desktop, android (currentDevice())
  sync/               sync folders (server, WebDAV, folder), the key store, pairing links
  pwa/                service worker registration, update prompt, install button
  practice/           practice engine glue (core generators, speech)
  exam/               exam timer and helpers
  audio/              saying a word or sentence: the pack's clip, else the system voice
  dictionary/         the dictionary pack in a browser (a worker), as the phone app has it
  feedback/           the feedback sheet: the report, a screenshot, a voice note
  fonts/              font files bundled with the app
  perf/               the speed report (Settings → Data → Advanced)
  native/             workers: the FSRS optimizer (WebAssembly) and SQLite for package files
  format.ts           pct, plural, formatBytes, relativeTime
```

Screens only talk to `AppServices` (`services/types.ts`) through `useServices()`. They never call
`@app/db`, `@app/anki` or `@app/nlp-client` services directly; pure helpers and types from
`@app/anki` and `@app/db` are fine.

The service worker is `apps/web/sw/sw.js`. The `vuurtoren-sw` plugin in `vite.config.ts` fills it
in and emits it as `/sw.js`, in the built app only. It precaches the app shell (scripts, styles,
SQLite wasm, latin fonts, icons, `offline.html`) and answers navigations network first, falling
back to the cached shell when offline, and to `offline.html` for that page's own address. It
never touches `/api`, `/nlp`, `/anki` or other origins.

### Services

The services are everything the screens can call. The composition root is
`createLiveServices(repo, { remoteChanged?, platform? })` in `services/live.ts`, and each domain
module gets only what it needs:

| Module              | Domain                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `platform.ts`       | `Platform`: `fetch` and device storage; `browserPlatform()` by default.                                                                                            |
| `liveSettings.ts`   | Settings (secrets in device storage), the NLP and AnkiConnect clients, Anki connection status.                                                                     |
| `liveLearner.ts`    | Learner-model and staircase cache with a version counter (`changed()` makes plans stale).                                                                          |
| `liveDictionary.ts` | Glosses (card gloss, then Wiktionary), sentence translation, word meanings in the sentence, cached.                                                                |
| `liveTexts.ts`      | Import, analysis, the list of your texts, reading plans, lookups, cloze answers, finished segments.                                                                |
| `liveLibrary.ts`    | Your texts: details, covers and shelves (`TextMetaUpdated`, `TextCoverSet`, `Shelf*`), cover images as blobs.                                                      |
| `liveStories.ts`    | The bundled stories with your coverage, and opening one (or the daily news) as a text.                                                                             |
| `liveExtras.ts`     | A text's extras (English, word pairs, meanings in the sentence), made once per analysis and synced in its bundle.                                                  |
| `livePairs.ts`      | Side by side: each sentence's English and its word pairs (`/translate/pairs`, or the provider's English).                                                          |
| `liveWords.ts`      | Inspector entry, words of a text, word actions, Anki sync, Words list, suggestions.                                                                                |
| `liveProfile.ts`    | Language profile, deck choices, Anki snapshot of the profile's sources.                                                                                            |
| `livePractice.ts`   | Practice sessions, answers, `buildWordData` (shared with courses).                                                                                                 |
| `liveGrammar.ts`    | Grammar hits of a text, topic overview and examples.                                                                                                               |
| `liveAI.ts`         | AI config and keys, stories, conversations, AI sentences, exam items.                                                                                              |
| `liveExam.ts`       | Exam attempts.                                                                                                                                                     |
| `liveToday.ts`      | Today: the day's plan and its lessons (the `today*.ts` modules), [algorithms 5.7](algorithms.md).                                                                  |
| `liveRoute.ts`      | The route: its stops, goals and moving on.                                                                                                                         |
| `liveNative.ts`     | Native mode: review queue, answers and undo, deck options, package import, the move from Anki, FSRS tuning.                                                        |
| `liveSync.ts`       | Sync: the sync folder, its credentials and the key on this device; pairing; one sync at a time; syncs by itself ([algorithms 9.6](algorithms.md#96-when-it-runs)). |
| `liveCourses.ts`    | Composition of `courses/`: `context` (shared lookups), `import`, `packs`, `views`, `anki`, `practice`, `grammar`.                                                  |

`mock*.ts` implement the same `AppServices` for `?demo` and for screen tests.

## Data flow

```mermaid
flowchart LR
  UI["screen"] -->|"AppServices call"| S["services/live*"]
  S -->|"append(event)"| R["VuurtorenRepository<br/>(@app/db)"]
  R -->|"projections"| S
  S -->|"analyze, gloss, grammar"| N["NlpClient -> /nlp"]
  S -->|"explicit click only"| A["@app/anki -> AnkiConnect"]
  S -->|"plans, models"| C["@app/core (pure)"]
  S -->|"BYOK"| AI["@app/ai -> provider"]
```

- **Writes** are events appended to the log (`TextImported`, `NoteAddedToAnki`, `ExerciseAnswered`,
  ...). Projections in `@app/db` turn them into tables. Nothing writes a table directly, except
  the analysis cache below.
- **A page that closes during a save.** `append` gives its events their ids and times at once and
  keeps them in localStorage until COMMIT (`kept.ts`), and the next start writes what is left before
  anything is read. An answer or "I know it" that is still reading what it needs is kept as a
  question and asked again then (`asked.ts`). A start waits about 1.5 s for this. What takes longer,
  such as a replay of a log of more than 300 events, goes on behind the first screen (`askAgain`),
  and Review, lessons, Today and sync wait for it. The browser writes localStorage to disk some seconds
  later, so a save can still be lost when the whole browser or app is killed within that time.
- **Event versions.** Each event is written with its payload version (`eventVersion` in
  `packages/db/src/types.ts`). An app keeps an event newer than it understands in the log
  without applying it, syncs it on, and applies it once updated (`canApply`, `unapplied_events`).
  `ExerciseAnswered` is v2 for an answer from a grammar topic session (`fromTopic`): it has no
  `state`, so an older app keeps it unapplied. Every other `ExerciseAnswered` is v1. The day's plan
  (`TodayPlanned`) and the route's events (`RouteMovedOn`, `RouteStopReached`,
  `RouteStopSheetSeen`) are v1.
- **Analysis cache.** Tokens and grammar hits from the language server are derived data.
  `saveTextAnalysis` and `saveTextGrammar` write them to `text_tokens` and `text_grammar` on
  this device. Sync sends this data separately from the event log, in [text
  bundles](#a-vuurtoren-server). There is one row per text, valid for its content hash and
  analyzer version. `analyzed_at` keeps a replayed `TextAnalyzed` event from
  an older log from overwriting a newer analysis. Rebuilds keep the cache, and a text without an
  analysis is analyzed when it is opened.
- **Reads** go through repository queries. The services cache what is expensive (learner model,
  reading plans, glosses), and drop the caches on `changed()` or when sync brings another
  device's changes (`autoSync`).
- **Modes.** The language profile's mode decides who holds the cards. In connected mode, Anki is
  read for snapshots and live card state. It is written only by the commands in `@app/anki`, and
  each of them also records its event. In native mode, the cards are events and projections in
  `@app/db` (`NativeNotesAdded`, `NativeReviewsAdded`, `CardReviewed`, `CardReviewUndone`, `NativeCardsChanged`,
  `NativeDeckOptionsSet`, `FsrsParamsSet`). The learner model reads them in place of the Anki
  snapshot, and the same commands act on them. Anki is then only read, by the move from Anki.
- **Native reviews** are scheduled on the device (`@app/core` native scheduler). The FSRS
  optimizer runs in a worker as WebAssembly, and a package file's SQLite collection is opened in
  another worker. Both work offline, in the browser and in the desktop app.
- **Degraded modes** (NLP, Anki, AI, translation, storage) report to one signal
  (`services/degraded.ts`) shown in the top bar, and on pages without one in the sidebar's foot and
  the phone's More sheet.

## A Vuurtoren server

A server stores encrypted sync files and gives devices access to the language tools. nginx
(`deploy/nginx.conf.template`) serves one page, **Your devices** (`deploy/devices`). It also proxies
`/api/` to `server/api` and `/nlp/` to `server/nlp`, asking `/api/auth/check` first
(`auth_request`). The check accepts a session cookie or the server's own token when it has one, and
for `/api/sync` and `/nlp/` also a device's sync token. A phone that syncs with a server uses that
server's `/nlp` with its sync token. The desktop app does too, and uses its bundled one when the
server can't be reached or when **Analyze texts on your server** is off. A session may read
sync files but not write them (a 403); only a sync token or the server's token writes.

**The page.** The owner signs in with the username and password and gets **Connect a device** (a
pairing code as a QR code and a link, `POST /api/sync/pair-code`), the list of devices with
**Remove** (`/api/auth/sync-tokens`), **Start new sync** (`POST /api/sync/start-new`) and the
earlier sync data with **Put back** (`POST /api/sync/put-back?name=`) and **Delete** (`GET` and
`DELETE /api/sync/archived`). Start new sync and Put back move the sync data aside, revoke every
sync token and answer `{ moved, loggedOut }`. With sign-in off the server checks no token, so
`loggedOut` is null and the page shows no device list. A device that stops syncing revokes its own
token (`DELETE /api/sync/token`, in the sync scope), so the list no longer shows it.

These routes need a session or the server's token and are checked for CSRF. A sync token gets a 401
on them, so a device cannot reach the owner's actions. The page is signed out, signed in, or, when
`/api/auth/me` does not answer, a single line that says so. Any 401 on an action returns it to
signed out. A device whose token was revoked sees a 401 on `/api/sync`, and the app reports it as
logged out. With sign-in off the device gets no 401: it finds another `vault.json`, or none, and
sync stops on it.

**Limits on wrong guesses** (`auth/ratelimit.ts`, in memory, per client address). There are four
limiters in `auth/index.ts`: sign-in (username and password), pairing codes, the server's token
(at sign-in or as a bearer token), and bearer tokens shaped like a sync token. The last one keeps
a device that was logged out by Start new sync from holding back the server's own token. A wrong
guess counts against the limiter that fits it, and a valid sync token is never counted.

**Text bundles.** A text's analysis, grammar hits and per-sentence extras (`text_extras`: English,
word pairs, in-context meanings) are derived data, never events. The device that made them puts
them, sealed, in its own sync folder (`devices/<id>/analyses/`). A device with no analysis of a
text takes them from there (`packages/db/src/sync/engine.ts`, `apps/web/src/services/liveExtras.ts`).
A device that has them takes a newer bundle only for an unopened text that gets English from AI, in
its first day (`newerBundle`, section 4.12 of algorithms.md). A device whose hits are of an older
grammar version (`GRAMMAR_VERSION`) also takes the newer hits, but its English changes only by that
rule, and it keeps its own analysis when the bundle's is of another analyzer version. When it takes
nothing from a bundle, it asks again a day later.

## A phone and its computer

A computer can be its phone's sync folder at home, with no server (Settings → Your devices →
Connect a phone). The computer app runs a small HTTPS server on the home Wi-Fi
(`apps/desktop/src-tauri/src/lan_server.rs`) that answers the phone's `/api/sync` calls
like a Vuurtoren server (`lan.rs`). Its header lists what differs. The server listens on the port it
used last time (47120 the first time). For a paired phone's sync token it also passes the nine
`/nlp/` routes that Add text needs on to the computer's language server (`lan::nlp_route`):
`GET /nlp/health` and `POST` to `/nlp/analyze/text`, `/nlp/extract/url`, `/nlp/extract/pdf`,
`/nlp/ocr`, `/nlp/ocr/text`, `/nlp/ocr/page`, `/nlp/ocr/pages` and `/nlp/thumbnail`. The list is short so that a phone never reaches
the language server's admin, pack, course, gloss or translation routes. Any other route, and any
caller without a paired token, gets a 404 before the body is read. Only the body, its content
type and, for `/nlp/ocr`, the `lang` and `review` parameters reach the language server
(`lan::nlp_target`). The phone uses its computer only to add texts
(`computerLanguageServer` in `liveSync.ts`); everything else comes over with sync.
`a_paired_phone_reaches_only_the_import_routes` in `lan_server.rs` pins the list.

- **Pairing.** The QR code holds the computer's address, the SHA-256 of its self-signed
  certificate and a ten-minute code (`https://vuurtoren.app/connect#lan=…&cert=…&code=…`). The phone trusts
  exactly that certificate (`pinned.rs`), and the code is exchanged for a sync token, as with a server. The
  code works once. The computer asks "Is this your phone?" first, and the phone waits for the
  answer (`/api/sync/pair` answers 202, then `/api/sync/pair/wait`), and the question shows on any
  screen. A phone with an older app version is told to update. With a yes the computer hands
  over the sync key with the token, so the phone joins at once, without the passphrase. A computer that
  doesn't sync yet starts with a recovery key only.
- **The typed code.** Without the camera the phone takes the address and the code. It connects to
  a private IPv4 address only, without trusting the certificate yet, and asks `/api/sync/prove`
  for an HMAC of a random nonce and the certificate it saw, keyed by the code. It trusts that
  certificate only when the HMAC matches, so someone in between can't show their own. Each proof
  uses one of the code's five tries. One proof is enough to guess the code offline, so
  the code stays safe only because it expires after ten minutes and the computer must say yes.
- **The folder.** The phones use the app's `sync-place/`, or the computer's own sync folder when
  it already syncs through one (Syncthing, Dropbox), so all devices share one folder.
- **Restarts and moves.** The computer listens again at start when phones are paired. If its
  address changes, the phone scans the code again. The certificate shows it is the same
  computer, and only the address is updated. A computer whose phones moved to another sync folder answers 410, and the
  phone says where to go. `/api/health` answers only a paired phone.

Android App Links claim only `https://vuurtoren.app/connect`. The fragment carries either
`server` and `code` or `lan`, `cert` and `code`. An external link opens a confirmation in
Your devices or Connect your phone before contacting the destination. The built-in scanner and
manual paste parse the same payload. See [the site release checks](../../site/README.md).

## Language server OCR

OCR turns photos and scanned pages into text. `POST /ocr` (one upload) and `POST /course/ocr` (a
whole book, as a background job) share one pipeline in `server/nlp`. A PDF page with a usable text
layer keeps it (`pdf.py`). Other pages are cleaned up first (`straighten.py`: the page is found in
the photo, flattened, deskewed and dewarped), and then read by RapidOCR (`rapid.py`, PaddleOCR
models on ONNX Runtime, and `ocr.py`), in Dutch only. The result is words with boxes and
confidences, and from those come the text, the layout blocks and the review flags
(`ocr_review.py`).

RapidOCR and its models come with the `ocr` extra of the Python package. The standard image and
the desktop sidecar have it (about 280 MB installed, 120 MB compressed: OpenCV 170 MB, ONNX
Runtime 73 MB, models 45 MB), and the `-slim` image has no OCR. `GET /health` reports `ocr` and
`ocrEngine`; the web app offers photos and scanned PDFs only when `ocr` is true.

Before the combined route below, the Android app read scanned pages on the phone with ML Kit and
sent only the words, their boxes and confidences to `POST /ocr/text` (`scan_text.py`). It still
does when the server cannot read the photos: `/health` has no `scanEngine` (an older server) or
it is false (`-slim`), or `/ocr/page` answers 404, 405 or 503. Add text then says so under Scan
pages (`scanNote`). The server rebuilds each page's text
from the lines and runs the same cleanup and review as `/ocr`, with ML Kit's 0-1 confidences
mapped onto the review's 0-100 scale. This route needs no RapidOCR, so the `-slim` image has it
too. Its review pages have no image, because the photos stay on the phone.

The app reads a scan in two steps. For each page it sends the scanner's cleaned photo (long
side 2000, JPEG quality 90, `READ_SIDE`) and ML Kit's words to `POST /ocr/page`, one page per
request, to the learner's own server or paired computer only. The server reads the letters with its own engine
(`scan_read.reader()`: PP-OCRv5 mobile detection and Latin recognition through RapidOCR) and
puts the lines it read into ML Kit's blocks, because ML Kit keeps columns apart and the engine
does not. The photo is not straightened, so the words stay on ML Kit's boxes. The upload is
closed before the page is read and nothing of the photo is written to disk, logged or kept; the
answer is the page's words, the name of the engine that read them (`engine`) and the regions
the layout detector found (`regions` and `layout`, below). Then `POST /ocr/pages` takes the pages as `/ocr/page` answered
them and makes the text, the title, the outline, the blocks, the page furniture it left out
(`left_out`) and the flags with the rules in `scan_layout.py`,
`scan_dutch.py` and `scan_pages.py` (reading order, page furniture, headings, lists, joined
words and the Dutch repairs). `/ocr/page` needs the engine and its two model files (12.7 MB,
`scan_models.py`), which the standard image and the desktop sidecar fetch at build time with
`scripts/fetch_scan_models.py` and check against pinned SHA-256 sums. On `-slim` it answers 503.
`GET /health` reports `scanEngine`, true when the engine and both model files are there.
The server keeps one engine and reads one page at a time, with at most four ONNX Runtime threads
(`VUURTOREN_OCR_THREADS` sets another number). `/ocr/pages` needs no engine. Its repairs and flags use the engine's thresholds, so it answers 422
to a page whose `engine` is not the server's (ML Kit's words, for one). `/ocr/text` stays
for older app builds.

The layout detector (`layout_detect.py`: PP-DocLayoutV4 on ONNX Runtime, 136.8 MB) finds the
regions of each page on a copy resized to 800 by 800. The standard image and the desktop sidecar
fetch it with the scan models and check it the same way. Inside a title or heading region a line
is a heading, inside a header, footer or page number region it is left out, and captions,
footnotes and side text stay in the text with a `mark`. Inside any other region a line is a
paragraph, and outside every region the rules decide. The detector runs under the engine's lock,
one page at a time. `GET /health` reports `layoutDetector`, and `layoutDetectorError` when the
model did not load. `VUURTOREN_LAYOUT=rules` switches it off, and the pages are then read with
the rules alone.

A photo chosen on the computer goes to `/ocr/page` with no hint when `/health` reports
`layoutDetector`. The server straightens it first (`straighten.py`), reads it with the detector,
and adds a small WebP of the page as read (`image`) for the check screen, made for the answer
and never kept. With the detector, `/ocr` reads images and scanned PDF pages the same way
(`run_scan_ocr`) and sends the outline, blocks and `left_out` too. Without it `/ocr` reads them
as described at the top of this section, and `/ocr/page` answers 503 to a photo with no hint.
The app sends the photo to `/ocr` when `/ocr/page` answers 404, 405, 415, 422 or 503. An image with several frames, like a phone JPEG with a second
picture in it or a TIFF with several pages, is read from its first frame on `/ocr/page`.

On the phone, `PageScanPlugin.kt` runs Google's document scanner (GmsDocumentScanning, up to 30
pages, with its gallery button; Import's Choose photo opens it too, since ML Kit cannot open it
on the gallery) and reads each page with ML Kit Text Recognition (the bundled Latin
model). `ScanWords.kt` turns ML Kit's words into page fractions with 0-1 confidences, the shape
`/ocr/text` takes and `/ocr/page` takes as its hint. `photo` gives a page at long side 1400 for
the check screen, or at the side asked for (at most 2000) for `/ocr/page`. Each scan lives in the app's private files, in `files/scans/<id>/`: the page
photos (`page-<n>.jpg`), `scan.json` (when it was made and how many pages), the words read from
each page (`page-<n>.json`), the text checked on the check screen and the server's title of it
(`checked.txt` and `title.txt`, written by `keepText` when no language server answered) and a
`pending` marker while the scanner is open.
`files/scans/.pending` names the scan the scanner is open for. The scanner answers through a
launcher that `MainActivity` registers in every `onCreate`, because Tauri keeps its own activity
results in memory only. So when Android closes Vuurtoren while the scanner is open, the pages are
still copied and the scan is listed under Saved scans on the next start (`PageScans.kt`). A scan
folder is deleted when its text is added to the library, on the check screen's Cancel, on Delete
under Saved scans, and when its scanner answer never came back. A scan stays when no language
server answers (no server, a connection that fails or times out, 502 or 504, at any step from
`/ocr/page` to the analysis), or when the paired computer can't be used (`importNlp` fails): the
import ends with `ScanKeptError` and Add text says where the scan waits. The layout of every page
is read on the phone first, so it is kept too. A text the learner checked on the check screen is
kept with the scan then, and only then. **Finish** on a scan with `checked.txt` sends that text
straight to the analysis, under the title in `title.txt` unless the learner typed one.

## Language server data packs

The NLP image holds code and libraries only. Its data come as versioned **data packs** on the
`/data` volume (`server/nlp/src/vuurtoren_nlp/packs.py`, manifest `packs.json` next to it):

| pack                  | contents                                     | archive | installed |
| --------------------- | -------------------------------------------- | ------- | --------- |
| `dictionary-nl`       | Wiktionary (Kaikki) glosses, forms           | 18 MB   | 39 MB     |
| `sentences-nl`        | Tatoeba sentences + lemma index              | 20 MB   | 47 MB     |
| `mt-nl-en`            | OPUS-MT nl→en, CTranslate2 int8              | 70 MB   | 84 MB     |
| `grammar-examples-nl` | derived: example sentences per topic         | 1.2 MB  | 4 MB      |
| `audio-nl`            | optional: spoken starter words, sentences    | 230 MB  | —         |
| `tts-nl`              | Piper Dutch voice, for computers without one | 58 MB   | —         |
| `asr-nl`              | on request: Dutch speech recognition         | 94 MB   | —         |
| `levels-nl`           | phones only: NT2Lex levels ("about A2")      | 0.07 MB | 0.07 MB   |

Four small files ship inside the Python package, not as packs: OpenTaal's separable compound verbs
(`compound-verbs-nl.txt.gz`, the split-verb check), NT2Lex word levels (`levels-nl.tsv.gz`,
"about A2"), heb or ben per verb from the Dutch Wiktionary (`aux-nl.tsv.gz`) and Vuurtoren's
added senses (`added-senses-nl.json`). Their sources and licenses are in `server/nlp/DATA_LICENSES.md`. Phones get the
levels as their own small pack, `levels-nl`, joined with the dictionary on the device.

Packs are published only on the data host, data.vuurtoren.app (one folder per pack version,
`packs-<version>/`). The `packs` workflow builds the archives as a workflow artifact; they are
uploaded there by hand, and the new `packs.json` is committed. Installers and servers take them
from there.

- **Manifest**: `{"format": 1, "packs": {name: {version, sha256, size}}}`. The archive is `<name>-<version>.tar.gz`, a
  deterministic tar.gz of one file or directory. A marker `<data>.pack.json` records what is
  installed (version, digest, source).
- **Install** runs at startup in a background thread when `VUURTOREN_PACKS` is `download` or `auto` (the images and the desktop app set it; the default is `off`), and on `POST /nlp/admin/packs`. Each missing
  or outdated pack comes from the first source that has it. That is `VUURTOREN_PACKS_DIR`
  (bundled archives, in the `-full` image and the desktop sidecar), then `VUURTOREN_PACKS_URL`
  (by default the data host, `https://data.vuurtoren.app/packs-<version>/`, with an optional
  `VUURTOREN_PACKS_TOKEN`), and then, with
  `VUURTOREN_PACKS=auto`, a local build from the pinned upstream sources with `scripts/`. Archives
  are checked by size and SHA-256, unpacked next to the target and renamed into place, and caches
  holding the old data are dropped. Data without a marker (a development build) is never replaced
  unless forced. Once installed, everything works offline. `GET /health` shows
  `packs.items.<name>.state` (`ok`, `outdated`, `unversioned`, `missing`) and `activity`.
- **Runtime**: `tts-nl` needs Piper and `asr-nl` needs sherpa-onnx (`PackSpec.needs`). Where the
  library is missing (Piper on `-slim`), the pack is not fetched, and `GET /health` shows
  `usable: false` with a `reason`. An installed pack is kept, so a volume can move between images.
- **Bundles**: which packs the `-full` image and the offline installer carry is in
  `pack_policy.json` (`bundles`), next to `packs.json`. `build_packs.py --bundle NAME` fetches or
  packs them, with the grammar examples. The same file lists the wordfreq and simplemma data the
  image and the desktop sidecar keep (`trim`, applied by `scripts/trim_site_packages.py`).
- **Grammar examples** are derived from the sentence pack and the grammar detectors, so they are
  not in `packs.json`. `build_packs.py` writes
  `grammar-examples-nl-<sentences version>-<detector hash>.tar.gz` next to the archives
  (`--grammar-from DIR` builds it from the sentence pack archive in `DIR`). The detector hash
  covers `grammar.py`, the lists in `rules/nl/` and the number of examples a topic keeps (400), so
  a change in any of them needs a new archive. The offline installer and the `-full` image bundle
  it, and the server unpacks it when it fits the installed sentences and the current detectors. The standard installer and the standard image build it on the device
  after the sentence pack arrives (about a minute), as they do when the detectors change.
- **Audio** (`audio-nl`, optional, about 230 MB) holds the starter words, their example sentences
  and the bundled stories (sentences and paragraphs), spoken with Google Chirp 3 HD, Aoede and
  Charon (`scripts/tts_google.py`, see [audio](audio.md)). The clips are laid out as
  `audio-nl/{female,male}/<id>.mp3` with `audio-nl/stories.json`, and the id comes from the text
  ([algorithms](algorithms.md#72-starter-words)). Without the pack, `ensure()` reports it and the
  app uses the system voice. The language server serves `GET /audio/<voice>/<id>.mp3`, which is a
  404 when the clip or the pack is missing (on the desktop this is the bundled server). The app
  fetches clips through its language-server client and caches them per session. When a clip is
  missing it falls back to the system voice, and then to nothing. `.apkg` exports carry the clips
  as `[sound:<id>.mp3]`: the device's own (the phone's pack, the desktop's bundled server), else the
  server's.
- **Releasing new data**: bump the pack's version in `packs.json` and run
  `uv run python scripts/build_packs.py --out dist/packs` (the `packs` workflow does this and
  keeps the archives and `packs.json` as an artifact). Then upload each archive to
  `packs-<version>/` on the data host, and commit the updated `packs.json`.
  By default the server downloads them from the data host.
- **Analyzer version**: `GET /health` and every `/analyze/text` result carry
  `analyzerVersion`. It is a hash of the spaCy, model and library versions, the token-shaping
  modules, the installed dictionary pack and whether SyntaxDot is installed. The grammar
  detectors are not in it, so a detector change does not analyze stored texts again. The analysis cache stores it
  (`text_tokens.analyzer_version`), and the repository records when each version first appeared
  on the device (`analyzerSeen`). When a text is opened and its analysis is older than the
  device's analyzer, the reader analyzes it again once, in the background. Another device's
  analysis from an old log is kept, and so is the analysis when an older analyzer comes back. A new analyzer version drops the
  text's grammar hits.
- **Grammar version**: `GRAMMAR_VERSION` (`apps/web/src/services/liveGrammar.ts`) goes up when
  the detectors change. Hits of an older version stay shown until newer ones are made. The opened
  text gets them at once. On a computer, `fillGrammar` renews the rest in the background, one
  text at a time, after any opened text, and rests after each text as long as the text took.
  A phone without a language server takes the newer hits from the computer's bundles.

## Checks

These are the checks to run before a change goes in.

- `pnpm build && pnpm typecheck && pnpm lint && pnpm test && pnpm format:check`
- `pnpm e2e`: Playwright tests (`apps/web/e2e`, 66 specs: the smoke test, the reader and book
  mode, layout, motion, the phone, the PWA, shelves, the tour and more), in demo and
  browser-storage mode, with the language server and AnkiConnect faked.
  CI builds the app once and runs these tests in four shards. The `e2e` job fails if any shard fails.
- `pnpm build && pnpm --filter @app/web speed`: the time of Today's first look with 20,000 answers,
  under 300 ms on a processor slowed down 4 times. For a computer with nothing else to do, so it is
  not in CI, where `today-speed.e2e.ts` checks how much is read.
- `pnpm knip`: unused files, exports and dependencies.
- `npx madge@8.0.0 --circular --extensions ts,tsx <package>/src`: no import cycles.
- `server/nlp`: `uv run ruff check && uv run ruff format --check && uv run pytest -q`.
