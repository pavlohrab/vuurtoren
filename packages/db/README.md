# @app/db

Local-first persistence for Vuurtoren. An append-only `events` table is the source of
truth; every other table is a projection that `rebuild()` can recreate by replaying the log.

## Entry points

| Import               | Contents                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `@app/db`            | `createRepository`, schema/migrations, ULID/HLC helpers, `contentHash`, types. No drivers |
| `@app/db/node`       | `createNodeDriver(path = ":memory:")` on `node:sqlite` (tests, CLI)                       |
| `@app/db/web`        | `createWebDriver(name = "vuurtoren")`: sqlite-wasm + opfs-sahpool in a dedicated worker   |
| `@app/db/native`     | `createNativeDriver(native)`: the desktop app's SQLite file via its Rust commands         |
| `@app/db/web/worker` | the worker script behind `@app/db/web`                                                    |
| `@app/db/testing`    | test helpers: a sync store in memory and a light Argon2id cost                            |

The root export never imports `node:sqlite` or the web driver, so apps tree-shake cleanly.

## API

```ts
const repo = await createRepository(driver, { deviceId?, now? });

await repo.append(event);              // event row + projection in one transaction
await repo.appendAll(events);          // several events in one transaction: all or none
await repo.listTexts();                // TextSummary[], newest first
await repo.getText(id);                // StoredText | null (content + tokens)
await repo.learnerModel("nl");         // LearnerModel (Map<key, {state, pKnown}>)
await repo.word("nl", "huis");         // WordInfo | null
await repo.words("nl", { state: "learning", query: "hu", limit: 50, offset: 0 });
await repo.staircase("nl");
await repo.setting<T>("key");
await repo.lastSnapshot("nl");         // { at, sources } | null
await repo.events(sinceId?);           // StoredEvent[] in id order (for sync)
await repo.rebuild();                  // truncate projections, replay all events (local only)
await repo.close();
repo.deviceId;
```

Public calls are serialized internally (one connection, no interleaved transactions).

Sync between devices lives in `src/sync/` and brings other devices' events in with
`importEvents`; see [Sync](../../docs/dev/algorithms.md#9-sync).

Helpers: `contentHash(text)` (SHA-256 hex of UTF-8, synchronous, pure) is the hash a
`TextAnalyzed` event must carry; `createUlidGenerator`, `createHlc` (`tick`/`receive`),
`compareHlc`, `migrate`.

### Semantics

- **TextImported** stores the text, `wordCount` = number of `/\p{L}+/u` matches. Re-importing an
  id replaces content and drops tokens computed for other content. Its optional `outline` (the
  text's headings) is stored in `texts.outline`: NULL when the event has none, `[]` when the text
  has no headings.
- **TextAnalyzed** is applied only if `contentHash` equals the stored content's hash, else ignored.
- **TextDeleted** removes text, tokens and reading progress. Progress for unknown texts is ignored.
- **AnkiSnapshotImported** replaces all `anki_words` of that language (latest snapshot wins).
- **WordStateSet** is last-write-wins per `(lang, key)` by HLC, independent of arrival order.
- **Effective word state** (`word`, `words`, `learnerModel`), first match wins:
  1. manual mark (override): `known` -> pKnown `max(anki p, 0.95)`; `ignored` -> 1; `unknown` -> 0;
     `learning` -> Anki p if Anki also says learning, else 0.3; `seen` -> 0.1
  2. Anki entry as imported
  3. app-created note (`NoteAddedToAnki`) -> `learning`, 0.2
  4. looked up only (`WordLookedUp`) -> `seen`, 0.1
  5. answered in Vuurtoren only (practice, cloze, book) -> `seen`
  6. otherwise absent

  Below the override, app evidence (`word_evidence`, from `ExerciseAnswered`, `ClozeAnswered`
  and `BookExerciseAnswered` with `keys`) is overlaid with `withAppEvidence` from `@app/core`:
  it can raise pKnown and make a word `learning` (`appLearning: true`), never demotes `known` /
  `ignored`, and fades with the repository clock.

- **Native cards** (`cards.ts`, native mode): `NativeNotesAdded` adds notes, cards, their
  review history and media names (blob ids); notes and cards already held are kept, note types
  and decks are added when missing. `CardReviewed` sets the card's schedule and logs the answer
  with the schedule before it; `CardReviewUndone` drops the answer and restores the schedule
  before it, then replays any later answers to the card (from another device) on top.
  With `corrects` ("I said it right") a `CardReviewed` changes the rating of that lesson review in
  its place, and an `ExerciseAnswered` replaces the misses it names. A mark or an earlier date that
  the card got since then stays.
  `NativeCardsChanged` (mark known, study first, memory recomputed after tuning, a due date
  moved by reading) sets schedule, suspension or new-queue position; memory and reading changes
  apply to the card as it is then, and only while its last answer is still the one they were
  made for, so they never undo an answer from another device. `NativeDeckOptionsSet` is last-write-wins per deck by HLC.
  `FsrsParamsSet` replaces the language's parameters. Queries: `nativeDecks`, `nativeQueue`,
  `nativeCard`, `nativeReviews`, `nativeStats`, `fsrsParams`, `nativeMedia`, `nativeNoteStatus`.
- **Today**: `TodayPlanned` stores every plan made for a day in `today_plans`. Reading a day gives
  the one that holds (`choosePlan` in `@app/core`): the plan the day's first answer belongs to, or
  the newest when nothing is answered. `known_marks` keeps the words marked "I know it" until the
  mark is taken back, and `last_active` the time of the last activity per language, also when the
  text read is deleted later.
- **Route**: `RouteMovedOn` is a move to the next lighthouse (`route_moves`, read by time and then
  id), `RouteStopReached` the first time a lighthouse was seen with its goals done
  (`route_reached`, the earliest time holds) and `RouteStopSheetSeen` that its sheet was shown
  (`route_sheets`). An event with a broken field or an unknown level stays in the log and changes
  no table.
- **Merged words**: `NativeCardsMerged` makes the notes of one word one note.
  `native_note_moves` and `native_card_moves` keep where each note and card went, and the word of
  the note. Later events about a card that went reach the card that stayed. Exercises, marks and
  day plans are read under the word that stayed (`wordsNow`), unless the old word has a note of its
  own again. A plan can then name one card twice. The day keeps its size, and one answer does both.
- **Start day**: the first open writes `SettingChanged` `start:<lang>` with the study day
  (`ensureStartDay`). `startDay` reads the earliest one written on any device.
- **Mode**: when the language profile is native, the learner model takes its per-word facts from
  the native cards (`nativeWordEntries`, same classification as Anki cards) instead of
  `anki_words`, and Vuurtoren-added notes not yet answered count as pending (`learning`, 0.2);
  `notes_added` and `prioritized` (connected-mode Anki actions) are left aside. Without a profile,
  or with a profile saved before modes existed, the mode is connected.
- "seen" words **are included** in `learnerModel` (state `seen`, pKnown 0.1); consumers that want
  only known/learning words filter by state.

## Using it in the web app (Vite)

```ts
import { createRepository } from "@app/db";
import { createWebDriver } from "@app/db/web";

const driver = await createWebDriver("vuurtoren");
if (!driver.persistent) showBanner("Private mode: data will not be saved");
export const repo = await createRepository(driver);
```

`vite.config.ts`:

```ts
export default defineConfig({
  optimizeDeps: { exclude: ["@sqlite.org/sqlite-wasm"] },
  worker: { format: "es" },
});
```

- `@sqlite.org/sqlite-wasm` must be excluded from dependency pre-bundling, otherwise Vite breaks
  the `new URL("sqlite3.wasm", import.meta.url)` lookup inside it.
- `@app/db/web` creates its worker with
  `new Worker(new URL("./worker.js", import.meta.url), { type: "module" })`, the form Vite
  recognizes; the worker and the `.wasm` asset are emitted into the build automatically.
- opfs-sahpool needs no COOP/COEP headers, but OPFS needs a secure context (https or localhost).
- A restore checks the backup in memory and then writes it over the saved database in one SQLite
  transaction. When the page is killed on the way, the next open rolls it back from the journal.
  The journal holds the old pages, so a restore needs free space of up to the size of the saved
  database, plus the extra size when the backup is bigger.
- Only one tab can hold the OPFS pool at a time; a second tab (or private mode) falls back to an
  in-memory database with `persistent === false`.

## Tests and CLI

```ts
import { createNodeDriver } from "@app/db/node";
const repo = await createRepository(await createNodeDriver("/path/to/vuurtoren.db"));
```

## Limitations

- Projections are computed in JS from a few small tables (`words()` loads all words of a
  language); fine for tens of thousands of words.
- Last-write-wins by HLC is implemented for word overrides, deck options, language profiles
  (`LanguageProfileSet`) and text metadata per field (`TextMetaUpdated`), and shelves are folded
  in HLC order; other projections follow log (id) order.
- `PRAGMA user_version` tracks the schema; databases from a newer version are rejected.
