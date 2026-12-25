import { relabelKey, type SegmentPlan } from "@app/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import type { ReadingView } from "../../services/types.js";
import { offersPractice, ReaderEnd } from "./ReaderEnd.js";

const WORDS = ["toren", "kroeg", "Utrecht", "brug"];
const NAME = "Utrecht";
const token = (key: string, i: number) => ({ i, key, label: "new", pKnown: 0 });
const plan = {
  tokens: WORDS.map((key, i) =>
    key === NAME ? { i, key, label: "ignored", pKnown: 1 } : token(key, i),
  ),
  clozes: [],
  introduce: [],
  gloss: [],
  newTypes: [],
} as unknown as SegmentPlan;
const view = (...ignored: string[]) =>
  ({
    tokens: WORDS.map((text, i) => ({ i, text, is_propn: text === NAME })),
    plans: [ignored.reduce((p, key) => relabelKey(p, key, "ignored"), plan)],
  }) as unknown as ReadingView;
/** What shows and what doesn't: jsdom lays nothing out. */
let sight: (shown: boolean) => void;
beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(told: (all: { isIntersecting: boolean }[]) => void) {
        sight = (isIntersecting) => act(() => told([{ isIntersecting }]));
      }
      observe() {}
      disconnect() {}
    },
  );
});
const taps = (...words: string[]) => new Map([[0, words]]);

function show(pageTaps: ReturnType<typeof taps>, data: ReadingView, book = true) {
  const End = () => (
    <ReaderEnd
      textId="t1"
      sourceRef={undefined as never}
      book={book}
      pageTaps={pageTaps}
      data={data}
      finishing={false}
      onFinish={() => {}}
    />
  );
  const router = createRouter({
    routeTree: createRootRoute({ component: End }),
    history: createMemoryHistory(),
  });
  return render(
    <ServicesProvider services={createMockServices({ latencyMs: 0 })}>
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ServicesProvider>,
  );
}

it("a tapped word that is ignored now is not among the words to practice", async () => {
  const { container } = show(taps("toren", "kroeg", "brug"), view("kroeg"));
  const link = await screen.findByRole("link", { name: "Practice these 2 words" });
  expect(link.getAttribute("href")).toContain("words=toren%2Cbrug&");
  expect(container.querySelector(".page-end-chips")).not.toHaveTextContent("kroeg");
});

it("offers no practice when only one word is left, and a tapped name still counts", () => {
  expect(offersPractice(taps("toren", "kroeg"), view())).toBe(true);
  expect(offersPractice(taps("toren", "kroeg"), view("kroeg"))).toBe(false);
  expect(offersPractice(taps("toren", NAME), view())).toBe(true);
});

it("in Book the button takes no focus while its page is not shown", async () => {
  show(taps("toren", "brug"), view());
  const link = await screen.findByRole("link", { name: "Practice these 2 words" });
  expect(link).toHaveAttribute("inert");
  sight(true);
  expect(link).not.toHaveAttribute("inert");
  sight(false);
  expect(link).toHaveAttribute("inert");
});

it("in Scroll the button takes the focus, and says how many words the lesson has", async () => {
  const many = Array.from({ length: 94 }, (_, i) => `woord${i}`);
  show(taps(...many), view(), false);
  const link = await screen.findByRole("link", { name: "Practice 10 of these words" });
  expect(link).not.toHaveAttribute("inert");
});
