/** A device that joined data in its first visit, with the real sync and profile code. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, configure, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type LanguageProfile, defaultProfile } from "@app/core";
import { App } from "../../App.js";
import { currentDevice } from "../../platform/index.js";
import { firstLevelOf } from "../../services/startStop.js";
import { createMockServices } from "../../services/mock.js";
import { PASS, PLACE, account, closeDevices } from "../../services/twoDevices.test-util.js";
import { MoveStopped } from "../../services/errors.js";
import type { AppServices } from "../../services/types.js";
import { visitServices } from "./joined.js";

vi.mock("../settings/DictionaryPack.js", () => ({
  DictionaryPackKeeper: () => null,
  DictionaryPack: () => null,
}));
vi.mock("../../platform/index.js", async (load) => {
  const real = await load<typeof import("../../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 40_000 });
const real = currentDevice();
const DRAFT = "vuurtoren.onboarding";
beforeEach(() => localStorage.clear());
afterEach(async () => {
  cleanup();
  vi.mocked(currentDevice).mockImplementation(() => real);
  localStorage.clear();
  await closeDevices();
});

const SOURCE = defaultProfile("nl", [{ deck: "Dutch::Core 2k" }], "connected").sources[0]!;
const IN_ANKI: LanguageProfile = {
  ...defaultProfile("nl", [SOURCE], "connected"),
  starterFrom: 3,
};
const USES = "Do you use Anki?";
const READY = "You are ready";
const title = (name: string) => screen.findByRole("heading", { name });
const button = (name: string | RegExp) => screen.findByRole("button", { name });

/** A computer whose words live in Anki (or without a profile), and a second device in its first visit. */
async function second(kind: "browser" | "android", theirs: LanguageProfile | null = IN_ANKI) {
  vi.mocked(currentDevice).mockReturnValue({ ...real, kind });
  const acc = account();
  const first = await acc.device();
  if (theirs) await first.save(theirs);
  else await first.repo.append({ type: "WordStateSet", lang: "nl", key: "huis", state: "known" });
  await first.start();
  const device = await acc.device();
  let paired: string | null = "https://home.example.org";
  const addStarterLevels = vi.fn(async () => ({ added: 4900, skipped: 0 }));
  const moveFromAnki = vi.fn(async () => {
    await device.save(defaultProfile("nl"));
    return { notes: 1, cards: 1, reviews: 1, words: 1, other: 0, vocabNotes: 1 };
  });
  const services: AppServices = {
    ...createMockServices({ latencyMs: 0 }),
    languageProfile: device.profile,
    saveLanguageProfile: device.save,
    syncStatus: async () => ({ ...(await device.sync.syncStatus()), paired }),
    syncNow: () => device.sync.syncNow(),
    setUpSync: async (_, how, pass, name) => {
      const r = await device.sync.setUpSync(PLACE, how, pass, name);
      paired = null;
      return r;
    },
    addStarterLevels: addStarterLevels as never,
    moveFromAnki: moveFromAnki as never,
  };
  const user = userEvent.setup();
  const open = () =>
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/welcome"] })} />,
    );
  /** The app is closed and started again. */
  const again = () => {
    cleanup();
    open();
  };
  const pass = async () => {
    await user.click(await button(/^I already use/));
    await user.type(await screen.findByLabelText("Passphrase or recovery key"), PASS);
    await user.click(await button("Join and sync"));
  };
  const last = kind === "android" ? "Get this phone ready" : READY;
  const join = async () => {
    await pass();
    await title(last);
  };
  const back = async () => {
    await user.click((await screen.findAllByRole("button", { name: "Back" }))[0]!);
    await title(USES);
  };
  const press = async (name: string | RegExp) => user.click(await button(name));
  open();
  return { acc, first, device, user, again, pass, join, back, press, last, addStarterLevels };
}
type Visit = Awaited<ReturnType<typeof second>>;

/** The first sync's files of the computer don't come down until `release`. */
function holdFirstSync({ device }: Visit) {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let reached = () => {};
  const waiting = new Promise<void>((done) => (reached = done));
  device.line.before = async (method, path) => {
    if (method !== "GET" || !/devices\/a+\/(?!device)/.test(path)) return;
    reached();
    await held;
  };
  return { release, waiting };
}

const PATHS: [path: string, way: (v: Visit) => Promise<void>][] = [
  [
    "Back, No",
    async (v) => {
      await v.join();
      await v.back();
      await v.press("No");
    },
  ],
  [
    "Back, Yes",
    async (v) => {
      await v.join();
      await v.back();
      await v.press("Yes");
    },
  ],
  [
    "Back, the other device again, Back, No",
    async (v) => {
      await v.join();
      await v.back();
      await v.press(/^I already use/);
      await title(v.last);
      await v.back();
      await v.press("No");
    },
  ],
  [
    "closed at the end, a new start, Back, No",
    async (v) => {
      await v.join();
      v.again();
      await title(v.last);
      await v.back();
      await v.press("No");
    },
  ],
  [
    "Back, closed, a new start, No",
    async (v) => {
      await v.join();
      await v.back();
      v.again();
      await title(USES);
      await v.press("No");
    },
  ],
  [
    "closed while the first sync ran, a new start, Back, No",
    async (v) => {
      const { release, waiting } = holdFirstSync(v);
      await v.pass();
      await waiting;
      v.again();
      await title(v.last);
      release();
      await v.device.sync.syncNow();
      await v.back();
      await v.press("No");
    },
  ],
  [
    "Back while the first sync ran, No",
    async (v) => {
      const { release, waiting } = holdFirstSync(v);
      await v.pass();
      await waiting;
      await v.back();
      release();
      await v.device.sync.syncNow();
      await v.press("No");
    },
  ],
  [
    "Back and No while the first sync ran",
    async (v) => {
      const { release, waiting } = holdFirstSync(v);
      await v.pass();
      await waiting;
      await v.back();
      await v.press("No");
      // The phone asks for a computer or a server until it knows that it has one.
      if (v.last !== READY) await v.press(/^(Continue|Not now)$/);
      await title(v.last);
      release();
    },
  ],
  [
    "Back and No before the passphrase had opened the data",
    async (v) => {
      let release = () => {};
      const held = new Promise<void>((done) => (release = done));
      let asked = false;
      v.device.line.before = async () => {
        asked = true;
        await held;
      };
      await v.pass();
      await waitFor(() => expect(asked).toBe(true));
      await v.back();
      await v.press("No");
      release();
    },
  ],
];

describe.each(["browser", "android"] as const)("%s that joined words in Anki", (kind) => {
  it.each(PATHS)("%s: the words stay in Anki on both", async (_, way) => {
    const v = await second(kind);
    await way(v);
    await title(v.last);
    if (v.last !== READY) await v.press("Next");
    await title(READY);
    await v.press("Open Today");
    await waitFor(() => expect(localStorage.getItem(DRAFT)).toBeNull());
    await v.acc.settle(v.device, v.first);
    expect(await v.first.profile()).toEqual(IN_ANKI);
    expect(await v.device.profile()).toEqual(IN_ANKI);
    expect(v.addStarterLevels).not.toHaveBeenCalled();
  });
});

describe.each(["browser", "android"] as const)(
  "%s that joined an account without a profile",
  (kind) => {
    /** The level and the rest, then Today. Both devices then have what was answered. */
    async function answers(v: Visit) {
      await title("How much Dutch do you know?");
      await v.press(/^I can read short texts/);
      await title("How many minutes a day do you want to study at most?");
      await v.press("Continue");
      await v.press("Not now");
      await title(READY);
      await v.press("Open Today");
      await waitFor(() => expect(localStorage.getItem(DRAFT)).toBeNull());
      await v.acc.settle(v.device, v.first);
      for (const d of [v.device, v.first])
        expect(await d.profile()).toMatchObject({
          mode: "native",
          starterFrom: firstLevelOf("A2"),
        });
    }

    it("is asked the questions, and its answers count", async () => {
      const v = await second(kind, null);
      await v.pass();
      await title(USES);
      await v.press("No");
      await answers(v);
    });

    it("Yes leads to the ways to bring the Anki cards", async () => {
      const v = await second(kind, null);
      await v.pass();
      await title(USES);
      await v.press("Yes");
      await title("Your Anki cards");
    });

    it("No before it is known: nothing is written until then, and it is not asked again", async () => {
      const v = await second(kind, null);
      const { release, waiting } = holdFirstSync(v);
      await v.pass();
      await waiting;
      await v.back();
      await v.press("No");
      if (kind === "android") await v.press(/^(Continue|Not now)$/);
      await title(v.last);
      expect(await v.device.profile()).toBeNull();
      release();
      await answers(v);
    });
  },
);

/** The app at its first visit, with a sync that says `sync`. */
async function visit(draft: object | null, sync: object, patch: Partial<AppServices> = {}) {
  if (draft) localStorage.setItem(DRAFT, JSON.stringify(draft));
  const base = createMockServices({ latencyMs: 0 });
  const status = { ...(await base.syncStatus()), ...sync };
  let profile: LanguageProfile | null = IN_ANKI;
  const saveLanguageProfile = vi.fn(async (p: LanguageProfile) => void (profile = p));
  const services: AppServices = {
    ...base,
    languageProfile: async () => profile,
    saveLanguageProfile,
    syncStatus: async () => status as never,
    ...patch,
  };
  render(
    <App services={services} history={createMemoryHistory({ initialEntries: ["/welcome"] })} />,
  );
  return { user: userEvent.setup(), saveLanguageProfile };
}
const press = async (user: ReturnType<typeof userEvent.setup>, name: string | RegExp) =>
  user.click(await button(name));
const SYNCS = {
  place: { kind: "server", label: "home" },
  last: { at: 1, sent: 1, received: 1 },
  devices: [
    { self: true, id: "a", name: "a" },
    { self: false, id: "b", name: "b" },
  ],
};

describe("a computer that synced before this visit", () => {
  it("chooses its Anki decks as before", async () => {
    const { user, saveLanguageProfile } = await visit(null, SYNCS);
    await press(user, "Yes");
    await user.click(await screen.findByRole("radio", { name: /Keep using Anki/ }));
    await press(user, "Continue");
    await title("Connect Anki");
    await screen.findByText(/Anki is connected/);
    await press(user, "Continue");
    await title("Which decks hold your Dutch words?");
    await screen.findByRole("checkbox", { name: /Dutch::Core 2k/ });
    await press(user, "Continue");
    await press(user, "Save and continue");
    await title("How much Dutch do you know?");
    expect(saveLanguageProfile.mock.lastCall![0].mode).toBe("connected");
  });

  it("a draft of 0.4.x at Where new words go goes on to the import", async () => {
    const moveFromAnki = vi.fn(async () => ({ notes: 1, cards: 7, reviews: 1 }));
    const { user, saveLanguageProfile } = await visit(
      { step: "destinations", usesAnki: true, move: true, sources: [SOURCE] },
      SYNCS,
      { moveFromAnki: moveFromAnki as never },
    );
    await press(user, "Save and continue");
    await title("Importing your decks");
    expect(saveLanguageProfile).toHaveBeenCalledTimes(1);
    await press(user, "Import");
    await screen.findByText(/Imported 7 cards/);
    expect(moveFromAnki).toHaveBeenCalledTimes(1);
  });

  it("I already use Vuurtoren on another device: nothing to join, so it is ready", async () => {
    const { user, saveLanguageProfile } = await visit(null, SYNCS);
    await title(USES);
    await waitFor(() => expect(screen.getByText("Step 1 of 5")).toBeInTheDocument());
    await press(user, /^I already use/);
    await title(READY);
    expect(saveLanguageProfile).not.toHaveBeenCalled();
  });
});

describe("a device whose words are in Anki, and that did not join in this visit", () => {
  const ALONE = { place: null, last: null, devices: [] };
  const HOW_MUCH = "How much Dutch do you know?";

  it.each([
    ["syncs already", SYNCS],
    ["began the sync itself", { ...SYNCS, began: true }],
    ["is alone", ALONE],
  ])("a computer that %s: No keeps them there, and shows the way to move them", async (_, sync) => {
    const { user, saveLanguageProfile } = await visit(null, sync);
    await press(user, "No");
    await title("Your Anki cards");
    expect(saveLanguageProfile).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Back" }));
    await title(USES);
  });

  it.each([
    ["began the sync itself", { ...SYNCS, began: true }],
    ["is alone", ALONE],
  ])("a phone that %s: No keeps them there", async (_, sync) => {
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    const { user, saveLanguageProfile } = await visit(null, sync);
    await press(user, "No");
    await waitFor(() => expect(screen.queryByRole("heading", { name: USES })).toBeNull());
    expect(saveLanguageProfile).not.toHaveBeenCalled();
  });

  it("a new person who kept Anki and then says No can still leave it, with the same decks", async () => {
    // Keep using Anki was saved a moment ago, then Back to the first question.
    const { user, saveLanguageProfile } = await visit(
      { step: "uses", usesAnki: true, move: false, decksInit: true, sources: [SOURCE] },
      ALONE,
    );
    await press(user, "No");
    await title("Your Anki cards");
    expect(JSON.parse(localStorage.getItem(DRAFT)!)).toMatchObject({
      usesAnki: true,
      sources: [SOURCE],
    });
    await user.click(screen.getByRole("radio", { name: /Move them into Vuurtoren/ }));
    await press(user, "Continue");
    await title("Connect Anki");
    await screen.findByText(/Anki is connected/);
    await press(user, "Continue");
    await user.click(await screen.findByRole("checkbox", { name: /Dutch::Core 2k/ }));
    await press(user, "Continue");
    await title(HOW_MUCH);
    expect(saveLanguageProfile.mock.lastCall![0].mode).toBe("native");
  });
});

describe("Move them into Vuurtoren, then Continue without Anki", () => {
  const OFF = async () => ({ connected: false, state: "not-running" }) as never;
  const word = { key: "huis", state: "known", source: "anki", noteIds: [1] };
  async function without(profile: LanguageProfile | null, words: object[]) {
    const v = await visit(
      null,
      { place: null, last: null, devices: [] },
      {
        ankiStatus: OFF,
        words: async () => words as never,
        ...(profile === IN_ANKI ? {} : { languageProfile: async () => profile }),
      },
    );
    await press(v.user, "Yes");
    await v.user.click(await screen.findByRole("radio", { name: /Move them into Vuurtoren/ }));
    await press(v.user, "Continue");
    await press(v.user, "Continue without Anki");
    await title("How much Dutch do you know?");
    return v;
  }
  const FRESH: LanguageProfile = { ...IN_ANKI, sources: [] };

  it("words in Anki stay there, with their decks, and the visit goes on as for them", async () => {
    const { user, saveLanguageProfile } = await without(IN_ANKI, []);
    expect(saveLanguageProfile).not.toHaveBeenCalled();
    // The level is a part of that profile, and nothing else of it changes.
    await press(user, /^I am starting/);
    await title(READY);
    expect(saveLanguageProfile.mock.calls.map(([p]) => p)).toEqual([
      { ...IN_ANKI, starterFrom: 1 },
    ]);
  });

  it("words that Vuurtoren made in Anki stay there too", async () => {
    const { saveLanguageProfile } = await without(FRESH, [word]);
    expect(saveLanguageProfile).not.toHaveBeenCalled();
  });

  it.each([
    ["with nothing in Anki", FRESH, []],
    ["with only a word known here", FRESH, [{ ...word, noteIds: [] }]],
    ["new here", null, []],
  ])("a person %s gets words in Vuurtoren", async (_, profile, words) => {
    const { saveLanguageProfile } = await without(profile, words);
    expect(saveLanguageProfile.mock.lastCall![0]).toMatchObject({ mode: "native", sources: [] });
  });
});

it("a phone that began a new sync on the page of the other device is asked about Anki", async () => {
  vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
  const { user } = await visit(
    { step: "join", otherDevice: true },
    { ...SYNCS, began: true },
    { languageProfile: async () => null },
  );
  await title(USES);
  await press(user, "Yes");
  await title("Your Anki cards");
});

describe("a join that a computer left with Back, and No meanwhile", () => {
  /** The passphrase is on its way until `release`. */
  async function opening() {
    const v = await second("browser");
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    let asked = false;
    let gone = false;
    v.device.line.before = async () => {
      asked = true;
      await held;
      if (gone) throw new Error("No connection");
    };
    await v.pass();
    await waitFor(() => expect(asked).toBe(true));
    await v.back();
    await v.press("No");
    return { ...v, release, fail: () => ((gone = true), release()) };
  }

  it("takes longer than the wait: the questions go on, and the account's profile wins", async () => {
    const v = await opening();
    // Nothing is written while it waits.
    expect(await v.device.profile()).toBeNull();
    expect(await screen.findByRole("button", { name: "No" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await screen.findByRole(
      "heading",
      { name: "How much Dutch do you know?" },
      { timeout: 20_000 },
    );
    v.release();
    await title(READY);
    await v.press("Open Today");
    await waitFor(() => expect(localStorage.getItem(DRAFT)).toBeNull());
    await v.acc.settle(v.device, v.first);
    expect(await v.first.profile()).toEqual(IN_ANKI);
    expect(await v.device.profile()).toEqual(IN_ANKI);
  });

  it("fails: the answer of a person who is new here is saved", async () => {
    const v = await opening();
    v.fail();
    await title("How much Dutch do you know?");
    expect(await v.device.profile()).toMatchObject({ mode: "native" });
  });
});

describe("the services of the visit", () => {
  const computer = { phone: false, otherDevice: true };
  /** `joins` ends the join. */
  function services(patch: Partial<AppServices>) {
    let joined = false;
    const base = createMockServices({ latencyMs: 0 });
    const { services: visit } = visitServices(
      {
        ...base,
        languageProfile: async () => IN_ANKI,
        syncStatus: async () =>
          ({ ...(await base.syncStatus()), ...(joined ? SYNCS : { place: null }) }) as never,
        syncNow: () => Promise.reject(new Error("Sync is not set up on this device.")),
        ...patch,
      },
      computer,
      async () => undefined,
    );
    return { visit, joins: () => void (joined = true) };
  }

  it("the minutes a day are saved, but not after a join, which keeps the other settings", async () => {
    const saveSettings = vi.fn(async () => undefined);
    const { visit, joins } = services({ saveSettings });
    await visit.saveSettings({ minutesPerDay: 45 });
    expect(saveSettings).toHaveBeenLastCalledWith({ minutesPerDay: 45 });
    joins();
    await visit.saveSettings({ minutesPerDay: 30 });
    expect(saveSettings).toHaveBeenCalledTimes(1);
    await visit.saveSettings({ minutesPerDay: 30, voice: "male" });
    expect(saveSettings).toHaveBeenLastCalledWith({ voice: "male" });
  });

  it("a move from Anki that runs when a join ends is told to stop", async () => {
    const wrote = vi.fn();
    const moveFromAnki: AppServices["moveFromAnki"] = async (_, stop) => {
      joins();
      if (await stop?.()) throw new MoveStopped();
      wrote();
      return {} as never;
    };
    const { visit, joins } = services({ moveFromAnki });
    expect(await visit.moveFromAnki()).toMatchObject({ cards: 0 });
    expect(wrote).not.toHaveBeenCalled();
  });

  it("a move that fails by itself still says why", async () => {
    const { visit } = services({ moveFromAnki: () => Promise.reject(new Error("Anki closed")) });
    await expect(visit.moveFromAnki()).rejects.toThrow("Anki closed");
  });

  it("a deck file never moves the words of the data that joined out of Anki", async () => {
    const importPackage = vi.fn(async () => ({ cards: 7 }) as never);
    const { visit, joins } = services({ importPackage });
    joins();
    expect(await visit.importPackage("t", ["a"])).toMatchObject({ cards: 0 });
    expect(importPackage).not.toHaveBeenCalled();
  });

  it("a deck file goes in beside words in Vuurtoren", async () => {
    const importPackage = vi.fn(async () => ({ cards: 7 }) as never);
    const { visit, joins } = services({
      importPackage,
      languageProfile: async () => defaultProfile("nl"),
    });
    joins();
    expect(await visit.importPackage("t", ["a"])).toMatchObject({ cards: 7 });
  });
});

it("a phone that joined and was closed at its deck file's words opens there again", async () => {
  vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
  await visit({ step: "convert", usesAnki: true, converts: true }, SYNCS, {
    languageProfile: async () => defaultProfile("nl"),
    ankiConversion: async () => ({ words: 3, levels: 3, rarer: 0, stay: 0 }),
  });
  await title("Make your Anki words Vuurtoren words?");
  // Also once the sync and the profile are read.
  await screen.findByText(/3 of your notes/);
  await title("Make your Anki words Vuurtoren words?");
});
