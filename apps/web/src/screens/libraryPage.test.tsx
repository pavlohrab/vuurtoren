/** Library's page: its head, the away line, the empty Library, loading and the error. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { currentDevice } from "../platform/index.js";
import { reportDegraded, resetDegraded } from "../services/degraded.js";
import { createMockServices } from "../services/mock.js";
import { textImports } from "../services/textImports.js";
import type { AppServices } from "../services/types.js";
import { layout } from "../shell/testLayout.js";
import { writeSupport } from "../support.js";
import { writeUpdates } from "../updates.js";

vi.mock("../platform/index.js", async (load) => {
  const real = await load<typeof import("../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

beforeEach(() => {
  resetDegraded();
  // Asked a moment ago: no request to GitHub, whose answer could come in the next test.
  writeUpdates({ checkedAt: Date.now() });
});
afterEach(() => {
  resetDegraded();
  vi.mocked(currentDevice).mockReset();
  vi.unstubAllGlobals();
  localStorage.clear();
  for (const j of textImports.list()) textImports.remove(j.id);
});

function phone() {
  const real = currentDevice();
  vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
}

type Place = { kind: string; label: string; computer?: boolean } | null;
const SERVER: Place = { kind: "server", label: "vuurtoren.example" };

function show(
  patch: Partial<AppServices> = {},
  place?: Place,
  error: string | null = null,
  unreachable = error !== null,
) {
  const base = createMockServices({ latencyMs: 0 });
  const services: AppServices = { ...base, ...patch };
  if (place !== undefined) {
    services.syncStatus = async () =>
      ({
        ...(await base.syncStatus()),
        place,
        error,
        ...(unreachable ? { unreachable } : {}),
        stopped: null,
      }) as never;
  }
  render(
    <App services={services} history={createMemoryHistory({ initialEntries: ["/library"] })} />,
  );
  return { services, user: userEvent.setup() };
}

const nlpGone = () => act(() => reportDegraded("nlp", "The server cannot be reached."));

/** A sync server that goes and comes back, as the last sync found it. */
function syncServer(gone = false, place: Place = SERVER) {
  const base = createMockServices({ latencyMs: 0 });
  let after = gone;
  const found = { gone };
  const s = {
    patch: {
      syncStatus: async () =>
        ({
          ...(await base.syncStatus()),
          place,
          error: found.gone ? "Cannot reach your server." : null,
          ...(found.gone ? { unreachable: true } : {}),
          stopped: null,
        }) as never,
      // As live.ts: false when nothing came in, and when the sync failed.
      autoSync: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 200));
        found.gone = after;
        return false;
      }),
    } satisfies Partial<AppServices>,
    /** The next sync finds it so: the app comes back into view and syncs. */
    async next(isGone: boolean) {
      after = isGone;
      await settle();
      act(() => void window.dispatchEvent(new Event("focus")));
      await settle();
    },
    /** The sync at the app's start finds it so. */
    atStart(isGone: boolean) {
      after = isGone;
      return s;
    },
  };
  return s;
}
const settle = () => act(() => new Promise((r) => setTimeout(r, 500)));
const addText = () => screen.queryByRole("link", { name: "Add text" });

const AWAY_SERVER =
  "Your server cannot be reached right now. What you read and practice is saved on this phone and syncs when it is back. You can add texts again then.";
const EMPTY_CAN =
  "You have no texts of your own yet. Add a web page, a PDF, a photo of a page or a pasted text.";
const away = () => screen.getByText(AWAY_SERVER);
/** `b` comes after `a` on the page. */
const follows = (a: Node, b: Node) =>
  (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

describe("Library's page", () => {
  it("Add text stays after a sync that failed although the server answered", async () => {
    phone();
    show({}, SERVER, "Your server returned an error (500). Try again later.", false);
    await screen.findByRole("heading", { name: "Stories for you" });
    expect(await screen.findByRole("link", { name: "Add text" })).toBeVisible();
    expect(screen.queryByText(AWAY_SERVER)).toBeNull();
  });

  it("Add text goes with the server and its row stays", async () => {
    phone();
    textImports.start(
      { kind: "paste", content: "Hallo.", title: "Mijn brief" },
      () => new Promise<string>(() => undefined),
    );
    const server = syncServer();
    show(server.patch);
    expect(await screen.findByRole("link", { name: "Add text" })).toBeVisible();
    await screen.findByRole("heading", { name: "Stories for you" });
    await server.next(true);
    expect(addText()).toBeNull();
    expect(screen.getByText("Mijn brief")).toBeInTheDocument();
    // Lost while the page is open: the line comes at the page's end, so nothing moves.
    expect(follows(screen.getByRole("heading", { name: "Your texts" }), away())).toBe(true);
  });

  it("has the away line under the head when the last sync did not finish", async () => {
    phone();
    layout("phone");
    show({}, SERVER, "no answer");
    const line = await screen.findByText(AWAY_SERVER);
    const stories = await screen.findByRole("heading", { name: "Stories for you" });
    expect(follows(line, stories)).toBe(true);
    expect(addText()).toBeNull();
  });

  it("says Your computer when the phone syncs with one", async () => {
    phone();
    show({}, { kind: "server", label: "Your computer", computer: true }, "no answer");
    expect(
      await screen.findByText(AWAY_SERVER.replace("Your server", "Your computer")),
    ).toBeVisible();
  });

  it("puts the line of a stopped sync under the head", async () => {
    phone();
    act(() => reportDegraded("sync", "Sync stopped.", undefined, 1, { stopped: true }));
    show({}, SERVER);
    const lines = () => document.querySelectorAll(".sync-stopped-line");
    await screen.findByRole("heading", { name: "Stories for you" });
    expect(lines()).toHaveLength(1);
    expect(follows(screen.getByRole("heading", { level: 1 }), lines()[0]!)).toBe(true);
  });

  it("an empty Library has one Add text", async () => {
    show({ listTexts: async () => [] });
    expect(await screen.findByText(EMPTY_CAN)).toBeVisible();
    const links = screen.getAllByRole("link", { name: "Add text" });
    expect(links).toHaveLength(1);
    // On a computer the band over it has the filled button.
    expect(links[0]).toHaveClass("k-btn--secondary");
  });

  it("an empty Library on a phone has one Add text, the filled one", async () => {
    layout("phone");
    show({ listTexts: async () => [] });
    await screen.findByText(EMPTY_CAN);
    const links = screen.getAllByRole("link", { name: "Add text" });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveClass("k-btn--primary");
    vi.unstubAllGlobals();
  });

  it("says on a phone alone how to add texts, with no Add text", async () => {
    phone();
    show({ listTexts: async () => [] }, null);
    expect(
      await screen.findByText(
        "You have no texts of your own yet. On a phone you add them through your computer or a server.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Connect a server" })).toBeInTheDocument();
    expect(addText()).toBeNull();
  });

  it("offers no Add text on an empty Library while the server is away", async () => {
    phone();
    show({ listTexts: async () => [] }, SERVER, "no answer");
    expect(await screen.findByText("You have no texts of your own yet.")).toBeVisible();
    expect(addText()).toBeNull();
  });

  it("last opened is the default, and a stored choice is kept", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const one = (await base.listTexts())[0]!;
    const texts = [
      { ...one, id: "a", title: "Appel", createdAt: 3, readAt: undefined },
      { ...one, id: "b", title: "Boom", createdAt: 1, readAt: 10 },
      { ...one, id: "c", title: "Citroen", createdAt: 2, readAt: undefined },
    ] as never;
    localStorage.setItem("vuurtoren.library.view", "all");
    const titles = async () =>
      (
        await within(await screen.findByRole("list", { name: "All texts" })).findAllByRole(
          "button",
          { name: /^Menu of / },
        )
      ).map((b) => b.getAttribute("aria-label")!.slice("Menu of ".length));
    show({ listTexts: async () => texts });
    expect(await titles()).toEqual(["Boom", "Appel", "Citroen"]);
    cleanup();
    localStorage.setItem("vuurtoren.library.sort", "title");
    show({ listTexts: async () => texts });
    expect(await titles()).toEqual(["Appel", "Boom", "Citroen"]);
  });

  it("draws the skeleton only after 150 ms", async () => {
    show({ listTexts: () => new Promise(() => undefined) });
    await screen.findByRole("heading", { name: "Your texts" });
    expect(document.querySelector(".lib-own .k-skeleton")).toBeNull();
    await waitFor(() => expect(document.querySelector(".lib-own .k-skeleton")).not.toBeNull());
  });

  it("says when the texts could not be loaded, with Try again (B55)", async () => {
    const listTexts = vi.fn(async () => {
      throw new Error("no database");
    });
    const { user } = show({ listTexts });
    await screen.findByText("Your texts could not be loaded.", {}, { timeout: 5000 });
    const before = listTexts.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(listTexts.mock.calls.length).toBeGreaterThan(before));
  });

  it("asks again for a text that is being planned (B56)", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const first = (await base.listTexts())[0]!;
    const listTexts = vi.fn(async () => [{ ...first, planning: listTexts.mock.calls.length < 2 }]);
    show({ listTexts });
    await waitFor(() => expect(listTexts.mock.calls.length).toBeGreaterThan(1), { timeout: 4000 });
  });

  it("hears a start sync that reached the server again, and keeps the line's room", async () => {
    phone();
    layout("phone");
    const server = syncServer(true).atStart(false);
    show(server.patch);
    const line = await screen.findByText(AWAY_SERVER);
    await settle();
    expect(line).not.toBeVisible();
    const stories = screen.getByRole("heading", { name: "Stories for you" });
    expect(follows(line, stories)).toBe(true);
    expect(addText()).not.toBeNull();
    // It asked once: hearing how a sync ended starts no other.
    expect(server.patch.autoSync).toHaveBeenCalledTimes(1);
    await server.next(true);
    expect(away()).toBeVisible();
    expect(follows(away(), stories)).toBe(true);
  });

  it.each([SERVER, { ...SERVER!, computer: true }])(
    "hears that the start sync got no answer (%o)",
    async (place) => {
      phone();
      const server = syncServer(false, place).atStart(true);
      show(server.patch);
      await screen.findByRole("link", { name: "Add text" });
      await settle();
      expect(screen.getByText(/cannot be reached right now/)).toBeVisible();
      expect(addText()).toBeNull();
    },
  );

  it("keeps Add text and says nothing when only the language part is away", async () => {
    phone();
    show({}, SERVER);
    await screen.findByRole("heading", { name: "Stories for you" });
    nlpGone();
    expect(addText()).not.toBeNull();
    expect(screen.queryByText(AWAY_SERVER)).toBeNull();
  });

  it("never says it cannot be reached beside a stopped sync", async () => {
    phone();
    act(() => reportDegraded("sync", "Sync stopped.", undefined, 1, { stopped: true }));
    const base = createMockServices({ latencyMs: 0 });
    show({
      syncStatus: async () =>
        ({ ...(await base.syncStatus()), place: SERVER, stopped: "refused" }) as never,
    });
    await screen.findByRole("heading", { name: "Stories for you" });
    nlpGone();
    expect(screen.queryByText(AWAY_SERVER)).toBeNull();
  });

  const needsAnki = async () => {
    const base = createMockServices({ latencyMs: 0 });
    return { ...(await base.learnerSummary()), lastSync: null, native: false };
  };
  const ANKI = /^Connect Anki so/;

  it("puts Connect Anki under the head when it is known before the page is drawn", async () => {
    phone();
    layout("phone");
    const base = createMockServices({ latencyMs: 0 });
    show({
      learnerSummary: needsAnki,
      syncStatus: async () => {
        await new Promise((r) => setTimeout(r, 200));
        return { ...(await base.syncStatus()), place: SERVER, stopped: null } as never;
      },
    });
    const line = await screen.findByText(ANKI);
    const stories = await screen.findByRole("heading", { name: "Stories for you" });
    expect(follows(line, stories)).toBe(true);
  });

  it("puts Connect Anki at the page's end when it comes late", async () => {
    show({
      learnerSummary: async () => {
        await new Promise((r) => setTimeout(r, 300));
        return needsAnki();
      },
    });
    const line = await screen.findByText(ANKI);
    expect(follows(screen.getByRole("heading", { name: "Your texts" }), line)).toBe(true);
  });

  describe("on a computer", () => {
    /** Known before the page is drawn, on a tablet, whose page waits for the last sync. */
    const early = async (patch: Partial<AppServices> = {}) => {
      const base = createMockServices({ latencyMs: 0 });
      phone();
      show({
        learnerSummary: needsAnki,
        syncStatus: async () => {
          await new Promise((r) => setTimeout(r, 200));
          return { ...(await base.syncStatus()), place: SERVER, stopped: null } as never;
        },
        ...patch,
      });
      await screen.findByRole("heading", { name: "Stories for you" });
      return within(screen.getByRole("region", { name: "Your texts" }));
    };

    it("has the notes in Your texts, under its head", async () => {
      writeSupport({ opens: 10, askedAt: null, never: false });
      const own = await early();
      const head = own.getByRole("heading", { name: "Your texts" });
      expect(follows(head, own.getByText(ANKI))).toBe(true);
      expect(follows(head, own.getByText("Vuurtoren is made by one person."))).toBe(true);
      expect(screen.getAllByText(ANKI)).toHaveLength(1);
    });

    it("has the update over the stories, where it is seen", async () => {
      writeUpdates({ checkedAt: Date.now(), latest: "99.0.0" });
      const own = await early();
      const card = screen.getByText("Vuurtoren 99.0.0 is out.");
      expect(follows(card, screen.getByRole("heading", { name: "Stories for you" }))).toBe(true);
      expect(own.getByText(ANKI)).toBeVisible();
    });

    it("has the away line there, and its room when the server is back", async () => {
      phone();
      const server = syncServer(true).atStart(false);
      show(server.patch);
      const line = await screen.findByText(AWAY_SERVER);
      expect(screen.getByRole("region", { name: "Your texts" })).toContainElement(line);
      await settle();
      expect(line).toBeInTheDocument();
      expect(line).not.toBeVisible();
    });

    it("does not scroll up when a note is closed", async () => {
      writeSupport({ opens: 10, askedAt: null, never: false });
      const { user } = show();
      const not = await screen.findByRole("button", { name: "Not now" });
      const title = screen.getByRole("heading", { level: 2, name: "Your texts" });
      const focus = vi.spyOn(title, "focus");
      await user.click(not);
      expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    });

    it("puts the focus on Your texts, where the closed note stood", async () => {
      writeSupport({ opens: 10, askedAt: null, never: false });
      const { user } = show();
      await user.click(await screen.findByRole("button", { name: "Not now" }));
      expect(screen.getByRole("heading", { level: 2, name: "Your texts" })).toHaveFocus();
    });

    it("keeps the room of the earlier days until they come", async () => {
      const base = createMockServices({ latencyMs: 0 });
      let come = () => {};
      const wait = new Promise<void>((r) => (come = r));
      show({ newsShelf: () => wait.then(() => base.newsShelf()) });
      await screen.findByRole("heading", { name: "Your texts" });
      await waitFor(() => expect(document.querySelector(".daily-room")).not.toBeNull());
      act(come);
      await screen.findByText("Stories and news from earlier days");
      expect(document.querySelector(".daily-room")).toBeNull();
    });
  });

  it("draws no Add text in the head before the texts are read", async () => {
    show({ listTexts: () => new Promise(() => undefined) });
    await screen.findByRole("heading", { name: "Your texts" });
    expect(addText()).toBeNull();
  });

  it("has Add text in the head while the first text is added", async () => {
    textImports.start(
      { kind: "paste", content: "Hallo.", title: "Mijn brief" },
      () => new Promise<string>(() => undefined),
    );
    show({ listTexts: async () => [] });
    await screen.findByText("Mijn brief");
    expect(await screen.findByRole("link", { name: "Add text" })).toHaveClass("k-btn--secondary");
  });

  it("puts the focus on the page's title after Not now on a phone", async () => {
    layout("phone");
    writeSupport({ opens: 10, askedAt: null, never: false });
    const { user } = show();
    await user.click(await screen.findByRole("button", { name: "Not now" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: "Library" })).toHaveFocus(),
    );
  });

  it("has no top bar on a phone", async () => {
    phone();
    show({}, SERVER);
    await screen.findByRole("heading", { name: "Stories for you" });
    expect(document.querySelector(".topbar")).toBeNull();
  });
});
