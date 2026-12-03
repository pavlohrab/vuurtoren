import { createMemoryHistory } from "@tanstack/react-router";
import { configure, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App.js";
import { createMockServices } from "./services/mock.js";
import { readLocal } from "./storage/local.js";

vi.mock("./storage/local.js", async (orig) => {
  const m = await orig<typeof import("./storage/local.js")>();
  return { ...m, readLocal: vi.fn(m.readLocal) };
});

beforeAll(async () => {
  configure({ asyncUtilTimeout: 5000 });
  await import("./screens/ReaderPage.js");
}, 30_000);
vi.setConfig({ testTimeout: 20_000 });

describe("ReaderPage: whole-text sums (P9)", () => {
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" }));
  });

  it("reads the reading speed once, not on every tap (P9)", async () => {
    const history = createMemoryHistory({ initialEntries: ["/read/t-utrecht"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    await screen.findByText(/min left/);
    const mock = vi.mocked(readLocal);
    mock.mockClear();
    let tapped = 0;
    for (const w of ["trein", "stad", "zus"]) {
      const el = screen.queryAllByText(w)[0];
      if (el) {
        await userEvent.click(el);
        tapped++;
      }
    }
    expect(tapped).toBeGreaterThan(0);
    const reads = mock.mock.calls.filter(([k]) => k === "vuurtoren-reading-wpm").length;
    expect(reads).toBeLessThanOrEqual(1);
  });
});
