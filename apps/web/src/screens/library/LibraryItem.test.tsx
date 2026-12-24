import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { currentDevice } from "../../platform/index.js";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import type { TextListItem } from "../../services/types.js";
import { LibraryItem } from "./LibraryItem.js";

vi.mock("../../platform/index.js", async (load) => {
  const real = await load<typeof import("../../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

const TEXT = {
  id: "t1",
  title: "Een brief",
  lang: "nl",
  sourceKind: "paste",
  createdAt: 0,
  wordCount: 120,
  analyzed: false,
  lastSegment: 0,
  coverage: null,
  newTypes: null,
  pages: null,
} as unknown as TextListItem;

function show(
  phone: boolean,
  variant: "grid" | "shelf" = "grid",
  text: TextListItem = TEXT,
  finished: string[] = [],
  onLongPress?: () => void,
) {
  const real = currentDevice();
  vi.mocked(currentDevice).mockReturnValue({ ...real, kind: phone ? "android" : real.kind });
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    syncStatus: async () => ({ place: null }) as never,
    finishedTexts: async () => finished.map((textId) => ({ textId }) as never),
  };
  const Item = () => (
    <LibraryItem
      text={text}
      variant={variant}
      menu={[]}
      onToggle={() => {}}
      selecting={false}
      selected={false}
      dragIds={() => ["t1"]}
      onLongPress={onLongPress}
    />
  );
  const router = createRouter({
    routeTree: createRootRoute({ component: Item }),
    history: createMemoryHistory(),
  });
  render(
    <ServicesProvider services={services}>
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ServicesProvider>,
  );
}

afterEach(() => vi.mocked(currentDevice).mockReset());

describe("LibraryItem", () => {
  it("on a phone without a server, a text not prepared yet waits for the computer", async () => {
    show(true);
    expect(await screen.findByText("Waiting for your computer")).toBeVisible();
  });

  it("on a computer All texts has the shelf's line too", async () => {
    show(false);
    expect(await screen.findByText(/^\d+ minutes?$/)).toBeVisible();
    expect(screen.queryByText("120 words")).toBeNull();
  });

  it("one line under a cover, without a dot", async () => {
    const read = { ...TEXT, analyzed: true, level: "A1", newTypes: 2 } as TextListItem;
    show(false, "shelf", read);
    expect(await screen.findByText("2 new words")).toBeVisible();
    const line = document.querySelector(".lib-item-meta")!;
    expect(line.textContent).toBe("2 new words");
    expect(line.childElementCount).toBe(1);
  });

  it("a finished text says Finished under its cover", async () => {
    show(false, "shelf", { ...TEXT, analyzed: true, newTypes: 2 } as TextListItem, ["t1"]);
    expect(await screen.findByText("Finished")).toBeVisible();
    expect(screen.queryByText("2 new words")).toBeNull();
  });

  it("a started text with no new words says the minutes left", async () => {
    show(false, "shelf", {
      ...TEXT,
      analyzed: true,
      newTypes: 0,
      wordCount: 1200,
      lastSegment: 1,
      pages: 4,
    } as TextListItem);
    expect(await screen.findByText(/^\d+ minutes? left$/)).toBeVisible();
  });

  it("a grid card has the shelf's one line, with what you know of the text", async () => {
    show(false, "grid", {
      ...TEXT,
      analyzed: true,
      newTypes: 2,
      coverage: 0.794,
      level: "A1",
      author: "NOS",
    } as TextListItem);
    expect(await screen.findByText("2 new words, 79% known")).toBeVisible();
    expect(screen.queryByText("about A1")).toBeNull();
    expect(screen.queryByText("NOS")).toBeNull();
    expect(screen.queryByRole("meter")).toBeNull();
  });
});

describe("LibraryItem's long press", () => {
  it("opens Move to with a finger held on the cover", async () => {
    const move = vi.fn();
    show(true, "shelf", TEXT, [], move);
    const cover = await screen.findByRole("link", { name: "Een brief" });
    vi.useFakeTimers();
    fireEvent.pointerDown(cover, { pointerType: "touch", button: 0, clientX: 5, clientY: 5 });
    vi.advanceTimersByTime(600);
    vi.useRealTimers();
    expect(move).toHaveBeenCalled();
  });
});

describe("LibraryItem's menu", () => {
  it("a cover's menu is named Menu of its title", async () => {
    show(false);
    expect(await screen.findByRole("button", { name: "Menu of Een brief" })).toBeVisible();
  });
});
