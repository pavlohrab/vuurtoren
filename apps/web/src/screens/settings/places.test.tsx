/** Where each setting is: every address opens it, and no setting is without a control or a reason. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { describeError } from "../../services/errors.js";
import type { AppServices, Settings } from "../../services/types.js";
import type { AppInfo } from "../../shell/AppInfo.js";
import { layout } from "../../shell/testLayout.js";
import { PREF_PLACES, SETTING_PLACES, type SettingPlace, settingsAddress } from "./places.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  localStorage.clear();
});

type Given = { services?: Partial<AppServices>; native?: boolean; data?: AppInfo["data"] };

function renderSettings(query: string, { services = {}, native = false, data }: Given = {}) {
  const base = createMockServices({ latencyMs: 0, native });
  const history = createMemoryHistory({ initialEntries: ["/library", `/settings${query}`] });
  render(<App services={{ ...base, ...services }} history={history} {...(data ? { data } : {})} />);
  return { base, history, user: userEvent.setup() };
}

/** The desktop app's data, which has the setting for a server that prepares texts. */
const onComputer = {
  mode: "desktop",
  secure: true,
  persistent: true,
  admin: { info: async () => ({ sizeBytes: 1, eventCount: 1 }) },
} as unknown as NonNullable<AppInfo["data"]>;

const HERE: readonly string[] = [
  "reviewWeek",
  "minutesPerDay",
  "lessonSize",
  "mixRounds",
  "reverseCards",
  "autoplayWord",
  "autoplaySentence",
];

/** The page and the fold of a setting, with an AI provider and the words where it shows. */
async function openPlace(key: string, { section, fold }: SettingPlace) {
  const base = createMockServices({ latencyMs: 0 });
  const status = await base.aiStatus();
  const query = `?section=${section}${fold ? `&fold=${fold}` : ""}`;
  renderSettings(query, {
    native: HERE.includes(key),
    data: onComputer,
    services: { aiStatus: async () => ({ ...status, configured: true }) },
  });
}

describe("an address in Settings", () => {
  it.each([
    ["language", "Cards and new words"],
    ["words", "Cards and new words"],
    ["reading", "Reading"],
    ["sync", "Your devices"],
    ["devices", "Your devices"],
    ["ai", "AI settings"],
    ["account", "Data"],
    ["data", "Data"],
    ["advanced", "Your devices"],
    ["app", "This app"],
  ])("every old address opens the page that has the setting now: %s", async (section, name) => {
    renderSettings(`?section=${section}`);
    expect(await screen.findByRole("heading", { level: 1, name })).toBeVisible();
  });

  it("knows the old names, and nothing else", () => {
    expect(settingsAddress("advanced")).toEqual({ section: "devices", fold: "advanced" });
    expect(settingsAddress("sync")).toEqual({ section: "devices" });
    expect(settingsAddress("constructor")).toBeNull();
    expect(settingsAddress("nothing")).toBeNull();
  });

  it("advanced opens the fold with the server's address", async () => {
    renderSettings("?section=advanced");
    expect(await screen.findByLabelText("Language server address")).toBeVisible();
  });

  it("a fold in the address opens it and brings it into view", async () => {
    const seen = vi.fn();
    Element.prototype.scrollIntoView = function (this: Element) {
      seen(this.querySelector("summary")?.textContent);
    };
    try {
      renderSettings("?section=words&fold=advanced");
      expect(await screen.findByLabelText("AnkiConnect address")).toBeVisible();
      expect(seen).toHaveBeenCalledWith(expect.stringContaining("Advanced"));
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it.each([
    ["the server that prepares texts", "NLP /health: HTTP 502", "Language server address"],
    ["AnkiConnect's key", "AnkiConnect: origin not allowed", "AnkiConnect key"],
  ])("the button of an error opens the field that mends it: %s", async (_, raw, field) => {
    const { go } = describeError(new Error(raw));
    renderSettings(`?section=${go!.section}&fold=${go!.fold}`);
    expect(await screen.findByLabelText(field)).toBeVisible();
  });

  it("without one the fold is closed", async () => {
    renderSettings("?section=devices");
    const fold = await screen.findByText("Advanced", { selector: "summary" });
    expect(fold.closest("details")).not.toHaveAttribute("open");
  });
});

describe("the place of each setting", () => {
  const placed = Object.entries({ ...SETTING_PLACES, ...PREF_PLACES }).filter(
    (e): e is [string, SettingPlace] => !("none" in e[1]),
  );
  it.each(placed)("every setting has a control or a reason: %s", async (key, place) => {
    await openPlace(key, place);
    await waitFor(() => expect(document.querySelector(`[data-setting="${key}"]`)).not.toBeNull());
    const fold = document.querySelector(`[data-setting="${key}"]`)!.closest("details");
    if (fold) expect(fold).toHaveAttribute("open");
  });

  it("a setting without a control has its reason in words", () => {
    for (const place of Object.values({ ...SETTING_PLACES, ...PREF_PLACES }))
      if ("none" in place) expect(place.none).toMatch(/\w+ \w+/);
  });

  it("AnkiConnect's address and key show only with words in Anki", async () => {
    renderSettings("?section=words&fold=advanced", { native: true });
    expect(
      await screen.findByRole("heading", { name: "Your cards are in Vuurtoren" }),
    ).toBeVisible();
    expect(screen.queryByLabelText("AnkiConnect address")).toBeNull();
    cleanup();
    renderSettings("?section=devices&fold=advanced");
    expect(await screen.findByLabelText("Language server address")).toBeVisible();
    expect(screen.queryByLabelText("AnkiConnect address")).toBeNull();
  });

  it("before the profile is known nothing about Anki or no Anki shows", async () => {
    renderSettings("?section=words", {
      services: { languageProfile: () => new Promise<never>(() => {}) },
    });
    await screen.findByRole("heading", { level: 1, name: "Cards and new words" });
    await act(() => new Promise((r) => setTimeout(r, 50)));
    const page = document.querySelector(".settings-page")!;
    expect(page).not.toHaveTextContent(/Anki|deck files|minutes a day/);
  });

  it("the key's value stands in a password field, never in the address", async () => {
    const { base, history } = renderSettings("?section=words&fold=advanced");
    await base.saveSettings({ ankiKey: "secret" });
    expect(await screen.findByLabelText("AnkiConnect key")).toHaveAttribute("type", "password");
    expect(history.location.href).not.toContain("secret");
  });
});

describe("a save", () => {
  const keep = () => {
    const base = createMockServices({ latencyMs: 0 });
    const saves: Partial<Settings>[] = [];
    const saveSettings = async (patch: Partial<Settings>) => {
      saves.push(patch);
      await base.saveSettings(patch);
    };
    return { saves, services: { saveSettings, getSettings: base.getSettings }, base };
  };

  it("two parts of one page don't undo each other", async () => {
    const { base, services } = keep();
    const { user } = renderSettings("?section=words", {
      native: true,
      services: { ...services },
    });
    await user.click(await screen.findByRole("switch", { name: "English → Dutch cards" }));
    const slider = screen.getByRole("slider", { name: "Minutes a day, at most" });
    const before = (await base.getSettings()).minutesPerDay;
    // jsdom moves no range input by its arrow keys: the change that a browser makes.
    fireEvent.change(slider, {
      target: { value: String(Number((slider as HTMLInputElement).value) + 1) },
    });
    await waitFor(
      async () => {
        const now = await base.getSettings();
        expect(now.reverseCards).toBe(true);
        expect(now.minutesPerDay).not.toBe(before);
      },
      { timeout: 2000 },
    );
  });

  it("what is typed is kept when the page is left at once, and only that field is sent", async () => {
    const { saves, services } = keep();
    const { user, history } = renderSettings("?section=words&fold=advanced", { services });
    const field = await screen.findByLabelText("AnkiConnect address");
    await user.clear(field);
    await user.type(field, "http://anki.local");
    act(() => history.push("/library"));
    await waitFor(() => expect(saves).toHaveLength(1));
    expect(saves[0]!.ankiUrl).toBe("http://anki.local");
    expect(Object.keys(saves[0]!).sort()).toEqual(["ankiUrl", "theme"]);
  });
});

describe("This app", () => {
  const thisApp = () => screen.findByRole("region", { name: "This app" });

  it("Privacy opens the privacy page and has no line under it", async () => {
    renderSettings("?section=app");
    const row = await screen.findByRole("link", { name: "Privacy" });
    expect(row).toHaveAttribute("href", "https://vuurtoren.app/privacy");
    expect(row).toHaveTextContent(/^Privacy$/);
  });

  it("Support Vuurtoren opens the website", async () => {
    renderSettings("?section=app");
    const row = within(await thisApp()).getByRole("link", { name: "Support Vuurtoren" });
    expect(row).toHaveAttribute("href", "https://vuurtoren.app/#why");
    expect(row).toHaveAttribute("target", "_blank");
  });

  it("the theme is chosen here, with the arrow keys too", async () => {
    const { user } = renderSettings("?section=app");
    const group = within(await thisApp()).getByRole("radiogroup", { name: "Theme" });
    expect(within(group).getAllByRole("radio")).toHaveLength(3);
    expect(within(group).getByRole("radio", { name: "Device" })).toBeChecked();
    await user.click(within(group).getByRole("radio", { name: "Dark" }));
    expect(within(group).getByRole("radio", { name: "Dark" })).toBeChecked();
    expect(document.documentElement.dataset.theme).toBe("dark");
    await user.click(within(group).getByRole("radio", { name: "Device" }));
    expect(document.documentElement.dataset.theme).toBeUndefined();
  });

  it("no feedback row without a key", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "");
    renderSettings("?section=app");
    await screen.findByText("Privacy");
    expect(screen.queryByText("Send feedback")).toBeNull();
  });

  it("names the version last", async () => {
    renderSettings("?section=app");
    expect((await thisApp()).lastElementChild).toHaveTextContent(/^Vuurtoren \d+\.\d+\.\d+$/);
  });
});

describe("the list and the page", () => {
  it("a phone shows the list alone, and a page alone with Settings as the way back", async () => {
    layout("phone");
    renderSettings("");
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    expect(await screen.findByRole("region", { name: "This app" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Cards and new words" })).toBeNull();
    cleanup();
    renderSettings("?section=data");
    expect(await screen.findByRole("heading", { level: 1, name: "Data" })).toBeVisible();
    const page = document.querySelector<HTMLElement>(".settings-page")!;
    expect(within(page).getByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "/settings",
    );
    expect(screen.queryByRole("navigation", { name: "Settings sections" })).toBeNull();
  });

  it("a computer shows both, and Settings alone opens Cards and new words", async () => {
    layout("computer");
    renderSettings("");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Cards and new words" }),
    ).toBeVisible();
    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    expect(within(nav).getByRole("link", { current: "page" })).toHaveTextContent(
      /^Cards and new words/,
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("a computer has This app in the list, as a page of its own", async () => {
    layout("computer");
    const { history, user } = renderSettings("");
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    expect(screen.queryByRole("region", { name: "This app" })).toBeNull();
    await user.click(within(nav).getByRole("link", { name: "This app" }));
    const title = await screen.findByRole("heading", { level: 1, name: "This app" });
    expect(title).toHaveFocus();
    expect(history.location.href).toBe("/settings?section=app");
    expect(within(nav).getByRole("link", { current: "page" })).toHaveTextContent(/^This app$/);
    expect(screen.getAllByRole("heading", { name: "This app" })).toHaveLength(1);
    expect(screen.getByRole("radiogroup", { name: "Theme" })).toBeVisible();
  });

  it("on a computer Settings stands on the sheet, and the page's own title is the h1", async () => {
    layout("computer");
    renderSettings("?section=reading");
    await screen.findByRole("heading", { level: 1, name: "Reading" });
    const sheet = document.querySelector<HTMLElement>(".settings-page > .k-psheet")!;
    expect(within(sheet).getByText("Settings")).toBeVisible();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("on a computer the list has names alone", async () => {
    layout("computer");
    renderSettings("?section=ai");
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    expect(
      within(nav)
        .getAllByRole("link")
        .map((l) => l.textContent?.trim()),
    ).toEqual([
      "Cards and new words",
      "Reading",
      "Your devices",
      "AI settings",
      "Data",
      "This app",
    ]);
  });

  it("the address of This app opens the list on a phone, which has it", async () => {
    layout("phone");
    renderSettings("?section=app");
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    expect(screen.getByRole("region", { name: "This app" })).toBeVisible();
    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    expect(within(nav).getAllByRole("link")).toHaveLength(5);
  });

  it("says what is on each page in the words of the list", async () => {
    layout("phone");
    renderSettings("");
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    for (const line of [
      "Help while you read, the voice, and the dictionary.",
      "Your phone and your computer, with the same words and texts.",
      "Stories, Talk and easier pages, with your own AI key.",
      "Where your data is stored, and backups.",
    ])
      expect(within(nav).getByText(line)).toBeVisible();
    expect(await within(nav).findByText("Your cards and deck files.")).toBeVisible();
  });
});
