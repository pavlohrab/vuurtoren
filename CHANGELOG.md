# Changelog

Versions follow [Semantic Versioning](https://semver.org/). Before 1.0 a minor version may change
the data format; the app migrates it and never downgrades it.

## Unreleased

- New words and blanks on each page follow how you read. The words you look up set the new words, and your answers set the blanks.
- A word you haven't met yet gets a first guess from how common it is.
- Names and small words like de, ik and en count as known when the app measures how much of a text you know.
- A page you read with the English shown is not counted as easy.
- Anki cards follow the forgetting speed of their own preset.
- Practice: each skill tunes its own schedule once it has enough answers, and a word's exercise level goes down as you forget the word.
- Practice: words you recall up to 90% of the time still count as needing practice.
- Practice: in a blank, the wrong options have the same ending as the answer and match the subject of the sentence.
- Practice: the count on Start matches the lesson it starts, and the keys list has D and H for de and het.
- A preposition is no longer joined to the verb before it, as in "op weg" or "uit de bus".
- The word sheet shows the meaning for the word's part of speech first.
- Today's cards and your level have one count and one name on every screen. Read says the minutes left, as the reader does.
- The app uses American spelling (Practice, analyze).
- Courses has a Beta tag while the textbooks are in the works.
- Each release also has a Google Play bundle for Android.
- The website has a privacy page and an Android beta page.

## 0.3.8 · 9 Dec 2026

- Fewer explanations in the app, and new texts in the tour.

## 0.3.7 · 8 Dec 2026

- The tour is shorter and shows what is on the screen.
- On a phone, a lesson's End session button is no longer hidden under the top bar.
- Today's counts agree between Read, Words and Practice.

## 0.3.6 · 8 Dec 2026

- The Study button on a word card names the meaning it studies, for example Study "to give up" first.
- A meaning studied from a sentence keeps its dictionary English on the card.

## 0.3.5 · 7 Dec 2026

- Met while reading lists the other meanings of a word you read, each with the sentence you met it in, and you can study each one on its own.

## 0.3.4 · 7 Dec 2026

- A story or news text opens on the phone even when the language server can't be reached.
- The app starts and syncs faster.
- The word card marks the meaning the sentence uses, and you can study each meaning on its own.
- A word with several meanings counts as one word in your progress and level.

## 0.3.3 · 6 Dec 2026

- Start reading opens the first story at the level your check found, and Read shows that shelf first.
- The tour's last step takes you back to the story you were reading.
- On the phone, Words shows today's cards and your level. The book has a small row with Library and the title.
- The word card says when a word is already one of yours ("In your words · learning").
- Grammar marks the next topic to practice.
- The daily story and the news reach the phone again.
- Continue reading shows up together with the rest of Read on the phone.
- Practice no longer goes blank when you skip the speaking exercises.
- Settings → Data → Server status says where your texts are analyzed.
- An address that doesn't exist shows a page with a way back to Read.

## 0.3.2 · 4 Dec 2026

- Today on Read: a short story each day at your level, with Earlier days under it. The Daily switch in the reading settings turns it off.
- A News shelf with the day's news in simple Dutch.
- The date on Today also turns at midnight when the app stays open.

## 0.3.1 · 4 Dec 2026

- Met while reading shows each word's meaning without a tap, also for words the dictionary doesn't have.
- Phone: a long word on the word card no longer runs into its forms, and the close button keeps its own corner.
- Phone: a word in Check your level, or in the word list, opens again after you close it.
- The web app at app.vuurtoren.app has Send feedback.

## 0.3.0 · 3 Dec 2026

- A word with two meanings gets a card for each. The starter words now include 383 of these, and in a text the word is marked by the meaning its sentence uses. Practice gives each meaning sentences that use it.
- The starter words were checked again, and 939 cards were corrected. Cards you already study take the corrected English and sentence.
- In a browser and on iPhone, the dictionary downloads once (18 MB) and works without a server.
- The reader, Words and the word panel open and update faster, and the app starts with less to load.
- Practice: Continue moves on at once, and a quick second answer counts.
- Phone: the word sheet opens and closes with a flick, a swiped message follows your finger, and the browser bar takes the app's colors.
- When something breaks, the error screen says where, and Feedback sends that along.

## 0.2.19 · 3 Dec 2026

- Read and the reader have the look of the website.
- Reader: a word tap is faster, and no tap is lost in a page turn.
- Reader: a short text keeps its two-page book.
- Better keyboard focus, contrast and screen reader names.
- Sync: a cover that failed to download comes on a later sync.
- Restore: a restore that fails keeps your old library open.
- Today: a restored library gets its own plan for the day.

## 0.2.18 · 1 Dec 2026

- Practice: after today's lesson it says Done for today; new words wait under Also, optional.
- Practice: back from a grammar page returns to the same exercise.
- Practice: a missed word really comes back at the end of the lesson.
- Practice: beginners get no perfect or past-tense exercises.
- Review: leaving and coming back keeps the cards you are retrying.
- Words shows how many reviews come tomorrow.
- Words on a computer shows the full dictionary card again.
- Gloss: the English under a word to learn is no longer crossed out.
- Side by side: click an English word to color its pair; Ctrl+click or a long press adds more.
- Phone: the Continue cover fills its card, and ⋯ sits just above the text.
- On an iPhone, add app.vuurtoren.app to your Home Screen.

## 0.2.17 · 1 Dec 2026

- On an iPhone or iPad: add Vuurtoren to your Home Screen from Safari (Share, Add to Home Screen). It opens full screen, and Safari keeps your data there.
- Words on a computer shows the full dictionary card again, with its numbered meanings.

## 0.2.16 · 1 Dec 2026

- A word with more than one meaning: the card names the meaning in your sentence, like Study "bench", and that meaning gets its own card and reviews.
- A word's meanings sit under it in Words, and Practice uses sentences in that meaning.
- Words you have already reviewed keep their one card.

## 0.2.15 · 1 Dec 2026

- Fixed: the server analyzes texts again. Since SyntaxDot came into the server image it could not run, and texts added on a phone failed. Update your server.
- If SyntaxDot can't run, the server now uses spaCy instead of failing.
- The Sentence tab says which parser read the sentence, and Server status says when SyntaxDot fails.

## 0.2.14 · 1 Dec 2026

- A computer that syncs with a server now analyzes texts there, and uses its own when the server is away (Settings → Advanced).
- Sync shows in the top bar, says what came in, and Next to read follows the device you read on last.
- Mark as not read in the reader's ⋯ menu.
- Side by side: paragraphs, English shown by default, click the English for the sentence, ⇄ for the structure.
- Gloss English is no longer crossed out; focus mode on a book dims nothing.
- The tour works on the phone and starts with "kerk".
- Write with AI keeps writing when you leave the screen.
- Today's reviews and practice are two tiles under your story.

## 0.2.13 · 1 Dec 2026

- Your first story comes right after setup.
- Practice: Another example after a right answer, and a few words to build with in Make a sentence.
- Words from a text keeps your place and choices, and shows faster.
- Faster page turns and story shelf.
- Check the Dutch now rewrites a story when the editor asks for it.
- Many small fixes in Practice, the reader, Import and Back.

## 0.2.12 · 30 Nov 2026

- Fixed full screen in the reader on the phone.

## 0.2.11 · 30 Nov 2026

- More of the text fits on your screen when you read on your phone.
- When you look up a word, its next review stays on the same date.
- You can now ask for an AI story of around 2,400 words. The app checks the Dutch by default.
- Vuurtoren uses newer models by default for OpenAI and Claude.
- We've made some of the app's instructions simpler, including the ones for adding a text and setting up sync.

## 0.2.10 · 30 Nov 2026

- A book on the Android phone fills the whole screen.
- The end of a lesson shows how it went and takes you back where you came from: the text, or Read.
- Practice starts at once, gives a word a fresh sentence after you got it right, and has Help me start for writing a sentence.
- Write with AI is a shorter form, and a story that leaves out a practice word is rewritten.

## 0.2.9 · 29 Nov 2026

- Practice on a phone: no more frame cutting the lesson at the sides, and a word no longer starts and then stops.
- Words on a phone: the list comes first, with search, Filters and ⋯ on top, then your words.
- Scroll mode puts the bars away while you read down.

## 0.2.8 · 29 Nov 2026

- On a phone the page is the screen, and the controls come when you ask for them. On a phone on its side the book shows one page.
- On a computer the reading tools fade while you read.
- A thin progress line, and the page no longer moves when the controls show.
- Volume keys turn pages on Android.
- Back to library from the reader and from the end of a text, and the end suggests the next story.
- Show English stays in the book.
- Read: Continue picks the book you read last, and the day's learning sits in a row under it. Stories come right under Today.
- The word card on a phone has Word details under the example.
- AI stories open on Android.

## 0.2.7 · 29 Nov 2026

- Today in one line. Read, Words and Practice all say "Today · 6 cards and 2 exercises", and when the daily limit keeps reviews for tomorrow, you see that before you start.
- Practice gives you the review that's due, and the end says what's left today.
- Covers: texts without one get a picture that fits the title.
- Reading progress no longer jumps back after a sync. A phone waiting for a text from your computer says so, and opens it when it's ready.
- Fixes: card counts, Words on narrow phones, long feedback, two devices starting sync at once.

## 0.2.6 · 29 Nov 2026

- No more black screen in the reader. In a book, after looking up words on one page and turning to a later one, the app could go black.
- A screen that fails says so. If something still goes wrong while a screen is drawn, you see what happened, with Try again and Back to library, instead of a black app.
- Feedback on a phone: the screenshot now takes only what's on the screen, and Send doesn't wait more than a few seconds for it. The report is kept and sent later if the network is slow.

## 0.2.5 · 28 Nov 2026

- Your Anki words can become Vuurtoren words. Settings → Your words shows how many of your Anki notes are words Vuurtoren knows, and one of your own words before and after. They get Vuurtoren's meaning, article, sentence and recordings. Your pictures, reviews and schedule stay. The words go into the level decks, where new words come in order of how common they are, and your level counts them. Rarer words get their own category. A backup of your decks is saved first.
- The welcome for Anki users offers this right after your decks come in. Then it says what your reviews show you know, without the 20-word check.
- The levels show which words came from Anki.
- Firefox opens without waiting for its storage question. The word list scrolls on a computer. In book mode a story's credit shows at the end. A known word the dictionary doesn't have no longer stops the welcome.
- The demo says it is slow in Firefox and works best in Chrome.

## 0.2.4 · 28 Nov 2026

- Firefox: book mode no longer lags on a long story.
- Faster: a word's stage and the review count do less work, and the tour no longer slows the reader down.
- The level check can be skipped. You then start at A1, and Check your level stays in Words.
- The demo has sound.

## 0.2.3 · 28 Nov 2026

- Practice has its own place. On the phone it's a tab next to Words; on a computer, its own row. It opens on today's lesson.
- Words shows where you are: your review, your level as a ring with what changed this week, and your words.
- Practice and each word now show four stages: Understand, Build, Write and Use. Practice also goes further: write the Dutch for an English word, and, with your own AI key, use a word in a sentence of your own.
- The welcome ends with three practice questions and a short check of the words you know, so Vuurtoren starts at your level.
- Merge your words. A word you have twice, from Anki and from Vuurtoren, becomes one card and keeps your reviews. Words that only look alike you decide one by one.
- Also review English → Dutch. A setting, off at first.
- Every story has a cover.
- Sync: Stop syncing works at once, and you can start a new sync right after. A dice button makes a passphrase of five easy words.
- Adding a text from a Wikipedia link works again. Practice is full width on a phone.
- Try it first at [demo.vuurtoren.app](https://demo.vuurtoren.app): what you do there stays in your browser.

## 0.2.2 · 28 Nov 2026

- Desktop app: the language server checks web addresses against the computer's own certificates.
- Desktop app: texts pasted from Wikipedia are analyzed again.
- Feedback from a computer carries the language server's log, and you can leave it out.

## 0.2.1 · 27 Nov 2026

- Desktop app on Windows: the language server no longer hangs at start.
- Side by side: a pair you tap stays lit.

## 0.2.0 · 27 Nov 2026

- The app is now called Vuurtoren (it was Kenning).
- Graded stories from A1 to B2.
- A Vuurtoren server is a sync place and a language server. Every device keeps its own data; the app opened from the server keeps its copy in the browser and chooses This server in Settings → Sync. `/api/rpc`, `/api/export`, `/api/import`, `/api/mcp` and MCP tokens are gone. Before you update a server that held your data, open it and download a backup (Settings → Data & backup); after the update, restore it in the browser (or the desktop app) and start sync from there.
- The language server accepts a device's sync token as well as a signed-in browser.
- Sync tokens can be allowed to change the passphrase and recovery key.
- The desktop app always runs on this computer; it no longer opens a server's page. Closing it sends the last changes first.
- Sync runs at start, a few seconds after a change, every 15 seconds while open and when you leave; files that did not sync are listed; a device that lost its key asks for the passphrase.
- GitHub is no longer a sync place. WebDAV is offered in the desktop app.
- Use with Claude: the stdio MCP server opens the desktop app's data file.
- The `-slim` language server no longer downloads the Dutch voice, which it can't use. `GET /health` shows such a pack with `usable: false` and the reason; one installed before stays.
- Building `-full` yourself: with `PACKS_URL`, or from the sources, it now holds the same packs as the published image (no speech recognition), and it needs a `BASE` image of this version or later.

## 0.1.0 · 19 Nov 2026

First release.

- Reader: Read, Cloze and Gloss modes, a new-words budget per page, cloze hints, word inspector with Add to Anki, Study first and Mark known.
- Anki: deck detection, learner model from SM-2 or FSRS, a language profile that decides which decks are read and where new words go.
- Import: paste, web address, PDF, photo (OCR), EPUB.
- Library, Words, Practice (own FSRS schedule, never written to Anki), Grammar (A1–C1 topics found in your texts), Courses (study along your textbook), Exam (A2 inburgeringsexamen practice and mock exams).
- Optional AI with your own key: Talk, stories, sentence explanations, example sentences. MCP server for Claude Desktop and Claude Code.
- Desktop app for Linux, Windows and macOS: works offline, data in one file.
- Self-hosting: Docker images, one SQLite file shared by your devices, sign-in, backups, Dockge stack with optional Cloudflare Tunnel.
