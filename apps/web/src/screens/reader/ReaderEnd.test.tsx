import { relabelKey, type SegmentPlan } from "@app/core";
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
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
const taps = (...words: string[]) => new Map([[0, words]]);

function show(pageTaps: ReturnType<typeof taps>, data: ReadingView) {
  const End = () => (
    <ReaderEnd
      textId="t1"
      sourceRef={undefined as never}
      book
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
  return render(<RouterProvider router={router} />);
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
