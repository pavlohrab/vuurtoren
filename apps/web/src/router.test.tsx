/** The app's first addresses: Today, Library, the day's lesson, and where Back leads from them. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";
import { App } from "./App.js";
import { layout } from "./shell/testLayout.js";
import { createMockServices } from "./services/mock.js";
import { systemBack } from "./shell/backStack.js";
import { writeSupport } from "./support.js";

const update = vi.hoisted(() => ({ on: false }));
vi.mock("./updates.js", async (original) => ({
  ...(await original<typeof import("./updates.js")>()),
  checksForUpdates: () => update.on,
  availableUpdate: async () => ({ version: "99.0.0", url: "https://example.test", notes: [] }),
  storedUpdate: () =>
    update.on ? { version: "99.0.0", url: "https://example.test", notes: [] } : null,
}));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  update.on = false;
});

function renderApp(path: string, services = createMockServices({ latencyMs: 0 })) {
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { history, services, user: userEvent.setup() };
}

const h1 = (name: string) => screen.findByRole("heading", { level: 1, name });

/** Where one system Back from this address leads, with nothing open. */
function back(from: string): string | undefined {
  const url = new URL(from, "http://app");
  let to: string | undefined;
  systemBack(
    { pathname: url.pathname, search: Object.fromEntries(url.searchParams) },
    { toTab: (root) => (to = root), up: (level) => (to = level.to), exit: () => (to = "out") },
  );
  return to;
}

describe("addresses", () => {
  it.each([
    ["/", "Today"],
    ["/?demo", "Today"],
    ["/home", "Today"],
    ["/library", "Library"],
  ])("%s opens %s", async (path, name) => {
    renderApp(path);
    expect(await h1(name)).toBeVisible();
  });

  it("/lesson starts the day's lesson and stays at its own address", async () => {
    const services = createMockServices({ latencyMs: 0, native: true, day: "kinds" });
    const start = vi.spyOn(services, "startToday");
    const { history } = renderApp("/lesson", services);
    // The empty frame has a × of its own, which goes when the lesson is there.
    await waitFor(() => expect(screen.getByRole("button", { name: /^(Close|End)/ })).toBeVisible());
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
    // Once more with the first exercise on the page: waitFor passes before a late second start.
    await screen.findByRole("region", { name: "Exercise" }, { timeout: 5000 });
    expect(start).toHaveBeenCalledOnce();
    expect(history.location.pathname).toBe("/lesson");
  });

  it("/lesson opens the day's flashcards while they come first", async () => {
    const services = createMockServices({ latencyMs: 0, native: true, day: "normal" });
    const { history } = renderApp("/lesson", services);
    await waitFor(() => expect(history.location.href).toBe("/review?from=today"));
    expect(await screen.findByRole("button", { name: /^Show answer/ })).toBeVisible();
  });

  it.each([
    ["/review?from=read", "Back to Words"],
    ["/review?from=library", "Back to Words"],
    ["/review?from=today", "Back to Today"],
    ["/review", "Back to Words"],
  ])("%s says where it goes back to: %s", async (path, label) => {
    const services = createMockServices({ latencyMs: 0, native: true });
    services.reviewQueue = async () => ({
      ...(await createMockServices({ latencyMs: 0, native: true }).reviewQueue()),
      cards: [],
      learning: [],
    });
    renderApp(path, services);
    expect(await screen.findByRole("link", { name: label })).toBeVisible();
  });
});

describe("Back", () => {
  it.each([
    ["/read/t1", "/library"],
    ["/import", "/library"],
    ["/read/t1/words", "/read/t1"],
    ["/review?from=today", "/"],
    ["/practice?from=today", "/"],
    ["/progress", "/"],
    ["/progress?from=practice", "/"],
    ["/practice?words=huis&from=read", "/library"],
    ["/practice?words=huis&from=library", "/library"],
    ["/review?from=read", "/library"],
    ["/practice?words=huis", "/practice"],
    ["/practice?start=1", "/practice"],
    ["/practice", "/words"],
    ["/lesson", "/"],
    ["/lesson?from=library", "/library"],
    ["/lesson?from=read", "/library"],
    ["/settings", "/"],
    ["/library", "out"],
    ["/", "out"],
    ["/intro", "out"],
    ["/intro?from=settings", "/settings"],
  ])("from %s leads to %s", (from, to) => {
    expect(back(from)).toBe(to);
  });
});

describe("Library and Today", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("Library has the cards that belong to it, and Today has none", async () => {
    writeSupport({ opens: 10, askedAt: null, never: false });
    update.on = true;
    renderApp("/library");
    // One card at a time, the update first.
    expect(await screen.findByText("Vuurtoren 99.0.0 is out.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Don't ask again" })).toBeNull();
    // On a computer Library starts with the text to go on with, as Today has it.
    expect(await screen.findByRole("region", { name: "Next to read" })).toBeVisible();
    cleanup();
    renderApp("/");
    expect(await h1("Today")).toBeVisible();
    expect(await screen.findByRole("region", { name: "Next to read" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Don't ask again" })).toBeNull();
    expect(screen.queryByText("Vuurtoren 99.0.0 is out.")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Your texts" })).toBeNull();
  });

  it("the tab bar goes to Library and back to Today", async () => {
    layout("phone");
    const { history, user } = renderApp("/");
    const nav = within(await screen.findByRole("navigation", { name: "Main" }));
    await user.click(nav.getByRole("link", { name: "Library" }));
    expect(await h1("Library")).toBeVisible();
    await user.click(nav.getByRole("link", { name: /^Today/ }));
    await waitFor(() => expect(history.location.pathname).toBe("/"));
    expect(await h1("Today")).toBeVisible();
  });

  it("the palette goes to Today and Library, and not to Read", async () => {
    const { user } = renderApp("/practice");
    // Practice has no top bar: the button stands at the sidebar's foot.
    await user.click(await screen.findByRole("button", { name: /^Command menu \(/ }));
    const palette = within(await screen.findByRole("dialog", { name: "Command menu" }));
    expect(palette.getByRole("option", { name: "Today" })).toBeInTheDocument();
    expect(palette.getByRole("option", { name: "Library" })).toBeInTheDocument();
    expect(palette.queryByRole("option", { name: "Read" })).toBeNull();
  });
});
