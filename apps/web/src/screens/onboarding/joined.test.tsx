/** A device that joined data in its first visit, with the real sync and profile code. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, configure, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type LanguageProfile, defaultProfile } from "@app/core";
import { App } from "../../App.js";
import { currentDevice } from "../../platform/index.js";
import { createMockServices } from "../../services/mock.js";
import { PASS, PLACE, account, closeDevices } from "../../services/twoDevices.test-util.js";
import type { AppServices } from "../../services/types.js";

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

/** A computer whose words live in Anki, and a second device in its first visit. */
async function second(kind: "browser" | "android") {
  vi.mocked(currentDevice).mockReturnValue({ ...real, kind });
  const acc = account();
  const first = await acc.device();
  await first.save(IN_ANKI);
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
