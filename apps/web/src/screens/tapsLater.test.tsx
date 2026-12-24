// @vitest-environment jsdom
/** The words tapped are kept without holding up the card that opens with the tap. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { contextGloss } from "@app/core";
import { ToastProvider } from "@app/ui";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ServicesProvider } from "../services/context.js";
import { createMockServices } from "../services/mock.js";
import type { ReadingView } from "../services/types.js";
import { useReadingSession } from "./readingSession.js";

beforeEach(() => localStorage.clear());
afterEach(() => void vi.restoreAllMocks());

const services = createMockServices({ latencyMs: 0 });

/** The reader's session beside a card that opens; `drawn` has each state that was on the page. */
async function reading() {
  const data = (await services.getReading("t-utrecht")) as ReadingView;
  const plan = data.plans[0]!;
  // "Mijn hond" is not the noun "mijn": such a word is not kept.
  const words = plan.tokens.filter((t) => t.key && !contextGloss(data.tokens[t.i]!).notTheCard);
  const drawn: { open: boolean; ended: boolean; taps: string[] }[] = [];
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider services={services}>
        <ToastProvider>{children}</ToastProvider>
      </ServicesProvider>
    </QueryClientProvider>
  );
  const { result } = renderHook(
    () => {
      const [open, setOpen] = useState(false);
      const session = useReadingSession({
        textId: "t-utrecht",
        data,
        plan,
        current: 0,
        mode: "read",
        startDone: false,
        anchorChar: undefined,
        screen: null,
        view: () => ({ blanks: false, english: new Set() }),
        setSegment: () => {},
        onFinished: () => {},
        onPass: () => {},
      });
      const taps = [...session.pageTaps.values()].flat();
      drawn.push({ open, ended: session.complete, taps });
      return { session, setOpen, taps };
    },
    { wrapper },
  );
  return { result, drawn, words };
}

it("the card opens before the tapped word is drawn", async () => {
  const { result, drawn, words } = await reading();
  drawn.length = 0;
  act(() => {
    result.current.setOpen(true);
    result.current.session.onTap(words[0]!.i);
  });
  expect(drawn[0]).toMatchObject({ open: true, taps: [] });
  expect(drawn.at(-1)).toMatchObject({ open: true, taps: [words[0]!.key] });
});

it("two quick taps are both kept, and a word marked known right after leaves them", async () => {
  // Nothing can be kept on this device: the list of this visit is all there is.
  const { result, words } = await reading();
  const [a, b, c] = [...new Map(words.map((w) => [w.key, w])).values()];
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("denied");
  });
  act(() => {
    result.current.session.onTap(a!.i);
    result.current.session.onTap(b!.i);
  });
  expect(result.current.taps).toEqual([a!.key, b!.key]);
  act(() => {
    result.current.session.onTap(c!.i);
    result.current.session.tapsFollow(b!.key!, "know");
  });
  expect(result.current.taps).toEqual([a!.key, c!.key]);
});

it("Finish pressed right after a tap ends the text with that word", async () => {
  const { result, drawn, words } = await reading();
  await act(async () => {
    result.current.session.onTap(words[0]!.i);
    await result.current.session.finishFlow();
  });
  expect(drawn.find((d) => d.ended)!.taps).toEqual([words[0]!.key]);
  expect(drawn.at(-1)).toMatchObject({ ended: true, taps: [words[0]!.key] });
});

it("an 'I know it' that lands after Finish takes only its word from the end, and Undo puts it back", async () => {
  const { result, words } = await reading();
  const [a, b, c] = [...new Map(words.map((w) => [w.key, w])).values()];
  act(() => {
    for (const w of [a, b, c]) result.current.session.onTap(w!.i);
  });
  await act(async () => {
    await result.current.session.finishFlow();
  });
  act(() => result.current.session.tapsFollow(b!.key!, "know"));
  expect(result.current.taps).toEqual([a!.key, c!.key]);
  act(() => result.current.session.tapsFollow(b!.key!, "undo"));
  expect(result.current.taps).toEqual([a!.key, c!.key, b!.key]);
  expect(localStorage.getItem("vuurtoren-tapped-words")).toBeNull();
});

it("Read it again forgets the kept words too", async () => {
  const { result, words } = await reading();
  const [a, b] = [...new Map(words.map((w) => [w.key, w])).values()];
  await act(async () => {
    await result.current.session.finishFlow();
  });
  // Another tab on the same text kept a word after this one ended it.
  localStorage.setItem("vuurtoren-tapped-words", JSON.stringify({ "t-utrecht": [[0, [a!.key]]] }));
  act(() => result.current.session.leaveEnd(false));
  act(() => result.current.session.onTap(b!.i));
  expect(result.current.taps).toEqual([b!.key]);
});
