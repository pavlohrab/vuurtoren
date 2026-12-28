/**
 * What the app reads first when it starts: the screen the person opens, Today's plan before all
 * when Today is open, and what nobody waits for at the end. The order is tested, not the time.
 */
import { type AppEvent, type SqlDriver, contentHash, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { addStarterWords, starterLevelOfRank } from "@app/anki";
import { defaultProfile, studyDayStart } from "@app/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createLiveServices } from "./live.js";
import {
  DAY,
  MIN,
  answered,
  cards,
  dueCards,
  dueItems,
  scheduleDue,
  starterList,
  topicAnswered,
} from "./todayTestKit.js";
import type { AppServices } from "./types.js";

const TODAY = studyDayStart(Date.now());
/** Its content is all the hash is made of. */
const CONTENT = "Wij zien een huis.";
const text = (id: string): AppEvent => ({
  type: "TextImported",
  textId: id,
  title: `Text ${id}`,
  lang: "nl",
  content: CONTENT,
  source: { kind: "paste" },
});

const A1 = "Vuurtoren · Woorden 1–500";
/** An answer to a card `ago` days back; `previous` says when the one before was. */
function remembered(cardId: number, ago: number, previous?: number): AppEvent {
  const schedule = (days: number) => scheduleDue(TODAY + 40 * DAY, TODAY - days * DAY);
  return {
    type: "CardReviewed",
    lang: "nl",
    ...{ cardId, rating: 3, at: TODAY - ago * DAY, durationMs: 3000, schedule: schedule(ago) },
    ...(previous === undefined ? {} : { previous: schedule(previous) }),
  };
}

const open: { close(): Promise<void> }[] = [];
beforeEach(() => {
  localStorage.clear();
  // Nothing here needs the network, and no request may leave.
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new TypeError("offline"))),
  );
});
afterEach(async () => {
  for (const r of open.splice(0)) await r.close();
  vi.unstubAllGlobals();
});

/** The app over a used database, and every statement it sends from now on. */
async function app(events: AppEvent[] = []) {
  const asked: string[] = [];
  const node = await createNodeDriver();
  const driver: SqlDriver = {
    ...node,
    exec: (sql, params) => {
      asked.push(sql.replace(/\s+/g, " ").trim());
      return node.exec(sql, params);
    },
  };
  // The learner is at A2, so the goal asks words of A1 a step further.
  const profile = { ...defaultProfile("nl", [], "native"), starterFrom: 3 };
  let now = TODAY - 30 * DAY;
  const repo = await createRepository(driver, { deviceId: "d", now: () => now });
  open.push(repo);
  await repo.append({ type: "LanguageProfileSet", profile });
  const words = starterList(1, 5);
  await addStarterWords((e) => repo.append(e), {
    lang: "nl",
    words,
    levels: [...new Set(words.map((w) => starterLevelOfRank(w.rank)))],
    held: new Map(),
  });
  await repo.appendAll([
    text("t1"),
    text("t2"),
    dueCards(5, 100, TODAY - DAY),
    ...dueItems(12, TODAY - DAY),
    topicAnswered("negation", TODAY - 3 * DAY),
    // Words of A1 that the goal of A2 asks a step further: remembered on two days, and not due.
    cards(["huis", "man", "vrouw"].map((key, i) => ({ key, id: 200 + i, deck: A1 }))),
    ...[200, 201, 202].flatMap((id) => [remembered(id, 12), remembered(id, 9, 12)]),
    // The last sentence of one was missed, so only what the goal asks can bring it another.
    answered("huis", TODAY - 5 * DAY, { correct: false, due: TODAY + 30 * DAY }),
    ...events,
  ]);
  now = TODAY + 6 * 60 * MIN;
  asked.length = 0;
  return { repo, asked, services: createLiveServices(repo) };
}

/** Where the plan of the day is written. */
const planned = (asked: readonly string[]) =>
  asked.findIndex((s) => s.startsWith("INSERT OR REPLACE INTO today_plans"));
const at = (asked: readonly string[], part: string) => asked.findIndex((s) => s.includes(part));

/** What Read and the app around it ask when they open. */
const readOpens = (s: AppServices): Promise<unknown>[] => [
  s.autoSync!("start"),
  s.listTexts(),
  s.shelves(),
  s.storyShelf(),
  s.learnerSummary(),
  s.practiceOverview(),
  s.languageProfile(),
];

it("reads for Today what Today needs before everything else that is asked", async () => {
  const alone = await app();
  await alone.services.autoSync!("start");
  await alone.services.today();
  const need = new Set(alone.asked.slice(0, planned(alone.asked)));

  const { services, asked } = await app();
  const others = readOpens(services);
  await services.today();
  const before = asked.slice(0, planned(asked));
  expect(before.filter((s) => !need.has(s))).toEqual([]);
  // Once: the learner model reads the same tables for the stories.
  expect(before.filter((s) => s.includes("json_extract(n.data, '$.aliases')"))).toHaveLength(1);

  // Nothing is dropped.
  await Promise.all(others);
  expect(at(asked, "FROM events WHERE type IN")).toBeGreaterThan(planned(asked));
  expect(at(asked, "group_concat(state")).toBeGreaterThan(planned(asked));
});

it("gives the same as one call after another", async () => {
  const [a, b] = [await app(), await app()];
  const together = [...readOpens(a.services), a.services.reviewOverview(), a.services.today()];
  const plain: unknown[] = [];
  for (const f of ["autoSync", "listTexts", "shelves", "storyShelf", "learnerSummary"] as const)
    plain.push(await (b.services[f] as (why: string) => Promise<unknown>)("start"));
  plain.push(await b.services.practiceOverview(), await b.services.languageProfile());
  plain.push(await b.services.reviewOverview(), await b.services.today());
  const got = await Promise.all(together);
  // Today may still count its lessons while the rest of the start is read. What it says then is
  // compared, so both are asked once more when their counts are there.
  const counted = async (s: AppServices) =>
    vi.waitFor(async () => {
      const day = await s.today();
      expect(day).toMatchObject({ counting: false });
      return day;
    });
  got[got.length - 1] = await counted(a.services);
  plain[plain.length - 1] = await counted(b.services);
  // The texts are planned in the background; which are done by now is not what is compared.
  expect(got.filter((_, i) => i !== 1)).toEqual(plain.filter((_, i) => i !== 1));
});

it.each(["with the start of the app", "before it"])("writes the start day %s", async (when) => {
  const { services, asked, repo } = await app();
  const today = services.today();
  if (when === "before it") await today;
  await Promise.all([today, ...readOpens(services)]);
  const wrote = at(asked, "INSERT INTO start_days");
  expect(wrote).toBeGreaterThan(-1);
  expect(wrote).toBeLessThan(at(asked, "WITH asked AS"));
  // One event, although two asked for it.
  const starts = (await repo.events()).filter(
    (e) => e.event.type === "SettingChanged" && e.event.key.startsWith("start:"),
  );
  expect(starts).toHaveLength(1);
});

it("reads what another screen needs before the count that waits in the menu", async () => {
  const { services, asked } = await app();
  const badge = services.reviewOverview({ later: true });
  // A screen that reads in two steps. Practice is no such screen: its count waits for the plan.
  await services.words({}).then(() => services.shelves());
  expect(at(asked, "key, skill, due, last_review")).toBe(-1);
  expect(await badge).toMatchObject({ native: true });
  expect(planned(asked)).toBeGreaterThan(-1);
});

it("moves the plan ahead when the person goes to Today while it waits", async () => {
  const { services, asked } = await app();
  const badge = services.reviewOverview({ later: true });
  const others = [services.words({}), services.listTexts(), services.shelves()];
  await services.today();
  expect(at(asked, "FROM events WHERE type IN")).toBe(-1);
  await Promise.all([badge, ...others]);
  expect(at(asked, "FROM events WHERE type IN")).toBeGreaterThan(planned(asked));
  // One plan for both.
  expect(asked.filter((s) => s.startsWith("INSERT OR REPLACE INTO today_plans"))).toHaveLength(1);
});

it("makes the English of texts and looks at the tuning after the screen's reads", async () => {
  const { services, asked, repo } = await app();
  await repo.saveTextAnalysis({
    textId: "t1",
    contentHash: contentHash(CONTENT),
    tokens: [],
    analyzerVersion: "v",
  });
  asked.length = 0;
  const behind = [services.autoSync!("start"), services.autoTune()];
  await Promise.all([services.shelves(), services.words({})]);
  expect(at(asked, "extras_at")).toBe(-1);
  await Promise.all(behind);
  await vi.waitFor(() => expect(at(asked, "extras_at")).toBeGreaterThan(-1));
});
