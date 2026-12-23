/** Practice shows the due words that a sync brought, the same as Today, and asks as many. */
import { ALL_SKILLS, type Exercise, UNGRADED } from "@app/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DAY,
  DAY0,
  type Kit,
  type TodayKit,
  answer,
  answered,
  closeAll,
  dueItems,
  sync,
  todaySetup,
  usedApp,
} from "./todayTestKit.js";

afterEach(closeAll);

const ask = { size: 20, skills: [...ALL_SKILLS] };
const graded = (xs: readonly Exercise[]) => xs.filter((e) => !UNGRADED.has(e.kind));
const due = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) =>
    answered(`${prefix}${i}`, DAY0 - 2 * DAY + i, {
      skill: "gender",
      kind: "gender",
      due: DAY0 + i,
    }),
  );
const device = (deviceId: string, events: Kit["events"] = [], o: Partial<Kit> = {}) =>
  todaySetup({
    deviceId,
    starter: [],
    events: [...usedApp(), ...events],
    settings: { lessonSize: 20 },
    ...o,
  });

/** `here` due words on this device, and a sync that brings `more` after `ms`. */
async function pair(here: number, more: number, ms = 200) {
  const other = await device("e", due("ver", more));
  let syncing: Promise<void> | null = null;
  const kit: TodayKit = await device("d", due("hier", here), {
    deps: {
      synced: () =>
        (syncing ??= new Promise<void>((done) => setTimeout(done, ms)).then(() =>
          sync(kit, other),
        )),
    },
  });
  return { kit, other, synced: () => syncing };
}
const counted = async (kit: TodayKit) => (await kit.practice.practiceOverview(ask)).due;
const start = async (kit: TodayKit) =>
  graded(await kit.practice.startPractice({ ...ask, dueOnly: true }));
const left = async (kit: TodayKit) => (await kit.services.today())!.progress.left;

describe.each([
  [5, 6],
  [0, 6],
])("%i due here and %i more from the sync that runs", (here, more) => {
  const all = here + more;

  it.each(["Practice", "Today", "Today and Practice"])("%s first", async (first) => {
    const { kit } = await pair(here, more);
    const day = first === "Practice" ? null : kit.services.today();
    if (first === "Today") await day;
    const said = await counted(kit);
    await day;
    await kit.services.todayCounted();
    expect([said, await counted(kit), await left(kit)]).toEqual([all, all, all]);
    expect(await start(kit)).toHaveLength(all);
    expect(graded((await kit.services.startToday())!.exercises)).toHaveLength(all);
  });

  it("Start on Practice first", async () => {
    const { kit } = await pair(here, more);
    expect(await start(kit)).toHaveLength(all);
    expect(await counted(kit)).toBe(all);
  });
});

describe.each([
  [5, 6],
  [0, 6],
])("%i due here, and a sync that brings %i more after the list was made", (here, more) => {
  const all = here + more;
  const later = async () => {
    const { kit, synced } = await pair(here, more, 2600);
    return { kit, synced };
  };

  it("Today makes its list again", async () => {
    const { kit, synced } = await later();
    const said = await counted(kit);
    await kit.services.today();
    await synced();
    expect([said, await left(kit), await counted(kit)]).toEqual([here, all, all]);
    expect(await start(kit)).toHaveLength(all);
  });

  it("only Practice is open", async () => {
    const { kit, synced } = await later();
    expect(await counted(kit)).toBe(here);
    await synced();
    expect([await counted(kit), await counted(kit)]).toEqual([all, all]);
    expect(await start(kit)).toHaveLength(all);
    expect(await left(kit)).toBe(all);
  });

  it("Practice counts again after a look at Today", async () => {
    const { kit, synced } = await later();
    expect(await left(kit)).toBe(here);
    expect(await counted(kit)).toBe(here);
    await synced();
    expect(await counted(kit)).toBe(all);
    expect(await start(kit)).toHaveLength(all);
    expect(await left(kit)).toBe(all);
  });
});

it("with only some skills on, the number of the others has the words of a later sync too", async () => {
  const kit = await device("d", dueItems(3, DAY0));
  const read = Array.from({ length: 6 }, (_, i) =>
    answered(`ver${i}`, DAY0 - 2 * DAY + i, {
      skill: "recognition",
      kind: "meaning-choice",
      due: DAY0 + i,
    }),
  );
  const other = await device("e", read);
  const recall = { size: 20, skills: ["recall" as const] };
  const first = await kit.practice.practiceOverview(recall);
  await sync(kit, other);
  const again = await kit.practice.practiceOverview(recall);
  expect([first.due, first.dueSkillOff]).toEqual([3, 0]);
  expect([again.due, again.dueSkillOff]).toEqual([3, 6]);
});

it("a sync that brings more between the count and Start leaves the number", async () => {
  const { kit, other } = await pair(5, 6);
  const said = await counted(kit);
  await other.repo.appendAll(due("nog", 4));
  await sync(kit, other);
  expect([said, (await start(kit)).length]).toEqual([11, 11]);
});

it("the numbers do not grow after answers and another sync", async () => {
  const { kit, other } = await pair(5, 6);
  expect(await counted(kit)).toBe(11);
  const lesson = await start(kit);
  for (const e of lesson.slice(0, 3)) await answer(kit, e);
  await other.repo.appendAll(due("nog", 4));
  await sync(kit, other);
  expect([await counted(kit), await counted(kit)]).toEqual([8, 8]);
  expect((await kit.services.today())!.progress).toMatchObject({ total: 11, done: 3 });
});

it("with words in Anki the due words stay for the day", async () => {
  const other = await device("e", dueItems(4, DAY0, ["a", "b", "c", "d"]));
  const kit = await device("d", dueItems(5, DAY0), { profile: { mode: "connected" } });
  const said = await counted(kit);
  await sync(kit, other);
  expect([said, await counted(kit), (await start(kit)).length]).toEqual([5, 5, 5]);
});

describe("the day's list can't be made", () => {
  /** A device whose list can't be written until `works` is called. */
  const broken = async (events: Kit["events"]) => {
    let fails = true;
    const kit: TodayKit = await device("d", events);
    const append = kit.repo.append.bind(kit.repo);
    vi.spyOn(kit.repo, "append").mockImplementation((e, ...rest) =>
      fails && e.type === "TodayPlanned"
        ? Promise.reject(new Error("The database is full"))
        : append(e, ...rest),
    );
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    return { kit, works: () => void (fails = false) };
  };
  afterEach(() => void vi.restoreAllMocks());

  it("Start gives the error and no empty lesson, and another try gives the lesson", async () => {
    const { kit, works } = await broken(due("hier", 5));
    await expect(start(kit)).rejects.toThrow("The database is full");
    works();
    expect(await start(kit)).toHaveLength(5);
    expect(await counted(kit)).toBe(5);
  });

  it("Practice says no number that is wrong", async () => {
    const { kit, works } = await broken(due("hier", 5));
    const parts: (number | undefined)[] = [];
    const onPart = (o: { due?: number }) => void parts.push(o.due);
    await expect(kit.practice.practiceOverview(ask, { onPart })).rejects.toThrow();
    expect(new Set(parts)).toEqual(new Set([undefined]));
    works();
    expect(await counted(kit)).toBe(5);
  });

  it("Start still gives what can be asked without the list", async () => {
    const { kit } = await broken(dueItems(5, DAY0));
    expect((await start(kit)).length).toBeGreaterThan(0);
  });
});
