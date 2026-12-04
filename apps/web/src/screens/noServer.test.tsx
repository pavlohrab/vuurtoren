import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import { resetDegraded } from "../services/degraded.js";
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

const ADD_TEXTS = "To add your own texts, use the desktop app or your own server.";
const COURSE = "Adding a course book needs the desktop app or your own server.";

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

  it("Courses says a course book needs the desktop app or a server", async () => {
    setup("/courses");
    expect(await screen.findByText(COURSE)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Add a course book" })).toBeNull();
  });

  it("Settings says the same next to the language server address", async () => {
    setup("/settings?section=data");
    const user = userEvent.setup();
    await user.click(await screen.findByText("Advanced"));
    await screen.findByLabelText("Language server address");
    expect(await screen.findByText(ADD_TEXTS)).toBeInTheDocument();
  });

  it("with a server address set, Settings does not say it", async () => {
    setup("/settings?section=data", "https://my.server/nlp");
    const user = userEvent.setup();
    await user.click(await screen.findByText("Advanced"));
    await screen.findByLabelText("Language server address");
    expect(screen.queryByText(ADD_TEXTS, { exact: false })).toBeNull();
  });

  it("never reports the language server as unreachable", async () => {
    setup("/library", "/nlp");
    await screen.findByRole("heading", { level: 1, name: "Read" });
    expect(screen.queryByText(/Language server unreachable/)).toBeNull();
  });

  it("with a server address set, the lines are gone and Add text is there", async () => {
    setup("/import", "https://my.server/nlp");
    expect(await screen.findByLabelText("Dutch text", { exact: true })).toBeInTheDocument();
    expect(screen.queryByText(ADD_TEXTS)).toBeNull();
    expect(screen.getByRole("button", { name: "Add text" })).toBeInTheDocument();
  });

  it("with a server address set, Courses offers the course book", async () => {
    setup("/courses", "https://my.server/nlp");
    expect(await screen.findByRole("link", { name: "Nederlands voor beginners" })).toBeVisible();
    expect(screen.queryByText(COURSE)).toBeNull();
  });
});
