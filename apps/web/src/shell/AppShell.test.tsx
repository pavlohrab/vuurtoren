import { createMemoryHistory } from "@tanstack/react-router";
import { configure, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { memo } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";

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

describe("AppShell: the More sheet theme item", () => {
  it("names its state and steps device, light, dark", async () => {
    localStorage.removeItem("vuurtoren-theme");
    const history = createMemoryHistory({ initialEntries: ["/settings"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    await userEvent.click(await screen.findByRole("button", { name: /More/ }));
    const item = (name: string) => screen.getByRole("menuitem", { name });
    await userEvent.click(item("Theme: device"));
    await userEvent.click(item("Theme: light"));
    expect(item("Theme: dark")).toBeInTheDocument();
    await userEvent.click(item("Theme: dark"));
    expect(item("Theme: device")).toBeInTheDocument();
    localStorage.removeItem("vuurtoren-theme");
  });
});

describe("AppShell: the More sheet", () => {
  it("stays in the page while closed, inert and hidden from screen readers", async () => {
    const history = createMemoryHistory({ initialEntries: ["/settings"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    const more = await screen.findByRole("button", { name: /More/ });
    const sheet = document.getElementById("nav-more-sheet")!;
    expect(sheet).toHaveAttribute("inert");
    expect(sheet).toHaveAttribute("aria-hidden", "true");
    expect(sheet).toHaveAttribute("data-rm-fade");
    // Closed, it is no menu: the reader keeps its bar while a menu is open (ReaderPage.tsx).
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(document.querySelector(".nav-more-scrim")).toHaveAttribute("data-rm-fade");
    await userEvent.click(more);
    expect(sheet).toHaveAttribute("data-open");
    expect(sheet).not.toHaveAttribute("inert");
    expect(screen.getByRole("menu", { name: "More" })).toBeInTheDocument();
    await userEvent.click(more);
    expect(sheet).not.toHaveAttribute("data-open");
    expect(sheet).toHaveAttribute("inert");
  });
});
