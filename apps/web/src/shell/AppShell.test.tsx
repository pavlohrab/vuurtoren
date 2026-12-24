import { createMemoryHistory } from "@tanstack/react-router";
import { configure, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { memo } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { SUPPORT_URL } from "../support.js";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import { layout } from "./testLayout.js";

const renders = vi.hoisted(() => vi.fn());

// The real sidebar, wrapped so each render of it is counted.
vi.mock("./SidebarNav.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("./SidebarNav.js")>();
  const Real = real.SidebarNav;
  return {
    ...real,
    SidebarNav: memo((props: Parameters<typeof Real>[0]) => {
      renders();
      return <Real {...props} />;
    }),
  };
});

beforeAll(async () => {
  configure({ asyncUtilTimeout: 5000 });
  await import("../screens/ReaderPage.js");
}, 30_000);
vi.setConfig({ testTimeout: 20_000 });
afterEach(() => vi.unstubAllGlobals());

describe("AppShell: the word panel", () => {
  it("opening the word panel doesn't redraw the sidebar", async () => {
    const history = createMemoryHistory({ initialEntries: ["/read/t-utrecht"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    await screen.findByRole("navigation", { name: "Main" });
    const word = await waitFor(() => {
      const el = document.querySelector(".k-tok");
      if (!el) throw new Error("no word yet");
      return el;
    });
    // Let the queries behind the nav (due counts, AI status) settle first.
    await new Promise((r) => setTimeout(r, 300));
    const before = renders.mock.calls.length;
    await userEvent.click(word);
    await waitFor(() =>
      expect(
        screen
          .getByRole("complementary", { name: "Inspector", hidden: true })
          .hasAttribute("inert"),
      ).toBe(false),
    );
    expect(renders.mock.calls.length).toBe(before);
  });
});

describe("AppShell: the sidebar's theme and Support", () => {
  it("names its state and steps device, light, dark", async () => {
    localStorage.removeItem("vuurtoren-theme");
    layout("computer");
    const history = createMemoryHistory({ initialEntries: ["/settings"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    const item = (name: string) => screen.getByRole("button", { name: `${name}. Switch theme` });
    await screen.findByRole("navigation", { name: "Main" });
    await userEvent.click(item("Theme: system"));
    await userEvent.click(item("Theme: light"));
    expect(item("Theme: dark")).toBeInTheDocument();
    await userEvent.click(item("Theme: dark"));
    expect(item("Theme: system")).toBeInTheDocument();
    localStorage.removeItem("vuurtoren-theme");
  });

  it("Support Vuurtoren opens the website", async () => {
    layout("computer");
    const history = createMemoryHistory({ initialEntries: ["/library"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const link = within(nav).getByRole("link", { name: "Support" });
    expect(link).toHaveAttribute("href", SUPPORT_URL);
    expect(link).toHaveAttribute("target", "_blank");
  });
});

describe("AppShell: the More sheet", () => {
  it("is in the page only while open, and a second tap on More closes it", async () => {
    layout("phone");
    const history = createMemoryHistory({ initialEntries: ["/settings"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    const more = await screen.findByRole("button", { name: "More" });
    // Closed, it is no layer: the reader keeps its bar while one is open (ReaderPage.tsx).
    expect(screen.queryByRole("dialog", { name: "More" })).toBeNull();
    await userEvent.click(more);
    expect(screen.getByRole("dialog", { name: "More" })).toBeVisible();
    expect(more).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(more);
    expect(screen.queryByRole("dialog", { name: "More" })).toBeNull();
    expect(more).toHaveAttribute("aria-expanded", "false");
  });
});
