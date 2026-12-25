import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import { resetDegraded } from "../services/degraded.js";
import { currentDevice } from "../platform/index.js";
import { ServerUnreachableError } from "../services/errors.js";
import type { AppServices } from "../services/types.js";

const site = vi.hoisted(() => ({ on: true }));
vi.mock("../platform/demoSite.js", async (load) => {
  const real = await load<typeof import("../platform/demoSite.js")>();
  return {
    ...real,
    get DEMO_SITE() {
      return site.on;
    },
  };
});

vi.mock("../platform/index.js", async (load) => {
  const real = await load<typeof import("../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

const ADD_TEXTS = "To add your own texts, use the desktop app.";
const COURSE = "Adding a textbook needs the desktop app.";
const PHONE_COURSE = "Adding a textbook needs the desktop app or your own server.";
const NO_COURSES =
  "You have no course yet. Press Add a course to add a course pack from your teacher.";

/** The browser app as the site serves it: no address of its own, so the default one. */
function setup(path: string, nlpUrl = "/nlp", patch: Partial<AppServices> = {}) {
  const base = createMockServices({ latencyMs: 0 });
  const services: AppServices = {
    ...base,
    getSettings: async () => ({ ...(await base.getSettings()), nlpUrl }),
    ...patch,
  };
  render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
}

beforeEach(() => {
  site.on = true;
  resetDegraded();
});
afterEach(() => resetDegraded());

describe("the browser app without a server", () => {
  it("Read says where adding texts works, under Your texts", async () => {
    setup("/library", "/nlp", { listTexts: async () => [] });
    expect(await screen.findByText(ADD_TEXTS, { exact: false })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add text" })).toBeNull();
  });

  it("/import shows the line and a link to the download page, no form", async () => {
    setup("/import");
    expect(await screen.findByText(ADD_TEXTS)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Download the desktop app" })).toHaveAttribute(
      "href",
      "https://vuurtoren.app/#get",
    );
    expect(screen.queryByLabelText("Dutch text", { exact: true })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add text" })).toBeNull();
  });

  it("Read shows no line while it is not known whether a server is set", async () => {
    setup("/library", "/nlp", { getSettings: () => new Promise(() => undefined) });
    await screen.findByRole("heading", { level: 2, name: "Your texts" });
    expect(screen.queryByText(ADD_TEXTS, { exact: false })).toBeNull();
  });

  it("Courses says a textbook needs the desktop app", async () => {
    setup("/courses");
    expect(await screen.findByText(COURSE)).toBeInTheDocument();
    // A course pack is the one way to add a course here.
    expect(await screen.findByRole("link", { name: "Add a course" })).toHaveAttribute(
      "href",
      "/courses/import?tab=pack",
    );
    expect(screen.getByText(/Adding a textbook needs the desktop app/)).toBeVisible();
  });

  it("the empty Courses page asks for a course pack only", async () => {
    setup("/courses", "/nlp", { courseList: async () => [] });
    expect(await screen.findByText(NO_COURSES)).toBeInTheDocument();
    expect(screen.getByText(COURSE)).toBeInTheDocument();
    for (const link of screen.getAllByRole("link", { name: "Add a course" }))
      expect(link).toHaveAttribute("href", "/courses/import?tab=pack");
  });

  it("a phone without a server still hears of its own server", async () => {
    site.on = false;
    const real = currentDevice();
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    setup("/courses/import");
    expect(await screen.findByText(PHONE_COURSE)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Download the desktop app" })).toBeNull();
    vi.mocked(currentDevice).mockReset();
  });

  it("Edit outline shows the line of Add a course, not the editor", async () => {
    setup("/courses/demo-course/edit");
    expect(await screen.findByText(COURSE)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Edit outline" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Download the desktop app" })).toBeVisible();
    expect(screen.queryByRole("list", { name: "Units" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save the outline" })).toBeNull();
  });

  it.each(["/nlp", "https://my.server/nlp"])(
    "Settings says what the language server address is for, at %s",
    async (url) => {
      setup("/settings?section=devices", url);
      await userEvent.click(await screen.findByText("Advanced"));
      await screen.findByLabelText("Language server address");
      expect(screen.getByText(/^The server that reads Dutch grammar/)).toBeInTheDocument();
      expect(screen.queryByText(ADD_TEXTS)).toBeNull();
    },
  );

  it("Grammar says nothing about the server when texts could not be checked", async () => {
    const base = createMockServices({ latencyMs: 0 });
    setup("/grammar", "/nlp", {
      grammarOverview: async () => ({ ...(await base.grammarOverview()), missing: 2 }),
    });
    await screen.findByRole("heading", { level: 1, name: "Grammar" });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(/unreachable/)).toBeNull();
  });

  it("a topic with no examples says nothing about the server", async () => {
    setup("/grammar/separable-verbs", "/nlp", {
      grammarExamples: async () => ({ library: [], tatoeba: [], tatoebaUnavailable: true }),
    });
    expect(await screen.findByText("No example sentences found yet.")).toBeInTheDocument();
    expect(screen.queryByText(/unreachable|language server/i)).toBeNull();
  });

  it("a topic with no examples says only that they are unavailable", async () => {
    for (const on of [true, false]) {
      site.on = on;
      cleanup();
      setup("/grammar/separable-verbs", "https://my.server/nlp", {
        grammarExamples: async () => ({ library: [], tatoeba: [], tatoebaUnavailable: true }),
      });
      const line = await screen.findByText(/^Example sentences are unavailable/);
      expect(line.textContent).toBe("Example sentences are unavailable.");
    }
  });

  it("Settings shows no Language server row, and Practice no server note, while alone", async () => {
    const down = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    vi.stubGlobal("fetch", down);
    try {
      setup("/settings?section=devices", "/nlp");
      await screen.findByText("Advanced").then((el) => userEvent.setup().click(el));
      await screen.findByText("Vuurtoren");
      await new Promise((r) => setTimeout(r, 100));
      expect(screen.queryByText("Language server")).toBeNull();
      expect(screen.queryByText(/Not reachable/)).toBeNull();
      cleanup();
      setup("/practice", "/nlp", {
        practiceOverview: async () => ({
          ...(await createMockServices({ latencyMs: 0 }).practiceOverview()),
          degraded: true,
        }),
      });
      await screen.findByRole("heading", { level: 1, name: "Practice" });
      await new Promise((r) => setTimeout(r, 100));
      expect(screen.queryByText(/doesn.t answer/)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("Practice keeps the server note with a server address set", async () => {
    setup("/practice", "https://my.server/nlp", {
      practiceOverview: async () => ({
        ...(await createMockServices({ latencyMs: 0 }).practiceOverview()),
        degraded: true,
      }),
    });
    expect(
      await screen.findByText(/can.t reach the server that prepares texts, so there are fewer/),
    ).toBeInTheDocument();
  });

  it("the phone and the browser app say it only when a server was set up", async () => {
    site.on = false;
    const base = createMockServices({ latencyMs: 0 });
    const degraded = { ...(await base.practiceOverview()), degraded: true };
    const NOTE = /can.t reach the server that prepares texts, so there are fewer/;
    for (const path of ["/practice", "/practice?words=huis,kat"]) {
      const asked = vi.fn(async () => degraded);
      setup(path, "/nlp", { practiceOverview: asked });
      await screen.findByRole("heading", { level: 1 });
      await waitFor(() => expect(asked).toHaveResolved());
      await new Promise((r) => setTimeout(r, 100));
      expect(screen.queryByText(NOTE)).toBeNull();
      cleanup();
      setup(path, "https://my.server/nlp", { practiceOverview: asked });
      expect(await screen.findByText(NOTE)).toBeInTheDocument();
      cleanup();
      // Its address is the default one, and the server is where it syncs.
      const sync = await base.syncStatus();
      setup(path, "/nlp", {
        practiceOverview: asked,
        syncStatus: async () => ({ ...sync, place: { kind: "server" } as never }),
      });
      expect(await screen.findByText(NOTE)).toBeInTheDocument();
      cleanup();
    }
  });

  it("the desktop app says it, as it brings its own server", async () => {
    site.on = false;
    const real = currentDevice();
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "desktop" });
    const degraded = { ...(await createMockServices().practiceOverview()), degraded: true };
    setup("/practice", "/nlp", { practiceOverview: async () => degraded });
    expect(
      await screen.findByText(/can.t reach the server that prepares texts, so there are fewer/),
    ).toBeInTheDocument();
    vi.mocked(currentDevice).mockReset();
  });

  it("the topic practice empty text blames the server only when it was not reached", async () => {
    const run = async (url: string, start: AppServices["startTopicPractice"]) => {
      cleanup();
      setup("/grammar/separable-verbs/practice", url, { startTopicPractice: start });
      return screen.findByText(/needs (more sentences|the server)/);
    };
    const empty = async () => [];
    for (const url of ["/nlp", "https://my.server/nlp"])
      expect((await run(url, empty)).textContent).toMatch(/^This topic needs more sentences/);
    const unreachable = async () => {
      throw new ServerUnreachableError();
    };
    expect((await run("https://my.server/nlp", unreachable)).textContent).toBe(
      "Practice needs the server that prepares texts, and Vuurtoren can't reach it right now. Try again later.",
    );
  });

  it("/courses/import has the sentence and the link, no upload form", async () => {
    setup("/courses/import");
    expect(await screen.findByText(COURSE)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Download the desktop app" })).toHaveAttribute(
      "href",
      "https://vuurtoren.app/#get",
    );
    expect(screen.queryByLabelText("Book file", { exact: false })).toBeNull();
    expect(screen.queryByText(/language server/i)).toBeNull();
  });

  it("shows neither line nor form until it is known whether a server is set", async () => {
    setup("/import", "/nlp", { getSettings: () => new Promise(() => undefined) });
    await screen.findByRole("heading", { level: 1, name: "Add text" });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText(ADD_TEXTS)).toBeNull();
    expect(screen.queryByLabelText("Dutch text", { exact: true })).toBeNull();
  });

  describe("with a server of its own (decision 284)", () => {
    const SERVER = "https://my.server/nlp";

    it("the address of Add text says where, with a way back and no form", async () => {
      setup("/import", SERVER);
      expect(await screen.findByText(ADD_TEXTS)).toBeInTheDocument();
      expect(screen.queryByLabelText("Dutch text", { exact: true })).toBeNull();
      expect(screen.queryByRole("button", { name: "Add text" })).toBeNull();
      const main = document.querySelector<HTMLElement>("#content")!;
      await userEvent.click(within(main).getByRole("link", { name: "Library" }));
      expect(await screen.findByRole("heading", { level: 1, name: "Library" })).toBeVisible();
    });

    it.each(["/courses/import", "/courses/import?tab=web"])(
      "%s says where a textbook goes and keeps the course pack (286)",
      async (path) => {
        setup(path, SERVER);
        expect(await screen.findByText(COURSE)).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Download the desktop app" })).toBeVisible();
        expect(screen.queryByLabelText("Book file", { exact: false })).toBeNull();
        expect(screen.queryByLabelText("Web pages, one address per line")).toBeNull();
        await userEvent.click(screen.getByRole("tab", { name: "Course pack" }));
        expect(screen.getByLabelText("Course pack file")).toBeInTheDocument();
      },
    );

    it("Courses asks for a course pack only (286)", async () => {
      setup("/courses", SERVER, { courseList: async () => [] });
      expect(await screen.findByText(NO_COURSES)).toBeInTheDocument();
      expect(screen.getByText(COURSE)).toBeInTheDocument();
      for (const link of screen.getAllByRole("link", { name: "Add a course" }))
        expect(link).toHaveAttribute("href", "/courses/import?tab=pack");
    });

    it.each([["with texts"], ["empty"]])("Library has the line and no button, %s", async (how) => {
      setup("/library", SERVER, how === "empty" ? { listTexts: async () => [] } : {});
      expect(await screen.findByText(ADD_TEXTS)).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Add text" })).toBeNull();
      expect(screen.queryByText(/On a phone you add them/)).toBeNull();
    });

    it("the command menu has no Add text", async () => {
      setup("/library", SERVER);
      await screen.findByText(ADD_TEXTS);
      await userEvent.keyboard("{Control>}k{/Control}");
      expect(await screen.findByRole("option", { name: /Start lesson/ })).toBeInTheDocument();
      expect(screen.queryByRole("option", { name: /Add text/ })).toBeNull();
    });
  });

  it("outside the browser app Add text stays, with a server address too", async () => {
    site.on = false;
    setup("/import", "https://my.server/nlp");
    expect(await screen.findByLabelText("Dutch text", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText(ADD_TEXTS)).toBeNull();
    expect(screen.getByRole("button", { name: "Add text" })).toBeInTheDocument();
  });

  it("outside the browser app, Courses still offers the textbook", async () => {
    site.on = false;
    setup("/courses/import", "https://my.server/nlp");
    expect(await screen.findByLabelText("Book file", { selector: "input" })).toBeInTheDocument();
    expect(screen.queryByText(COURSE)).toBeNull();
    expect(screen.queryByText(PHONE_COURSE)).toBeNull();
  });
});
