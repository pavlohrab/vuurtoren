/** The word card over the reader's page: what opens it, what closes it and what it leaves alone. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { LONG_PRESS_MS } from "../../platform/useLongPress.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { fakePhoneSheet, flowWord } from "./fakeFlowLayout.js";

const SLOW = { timeout: 5000 };
beforeAll(() => import("../ReaderPage.js"), 30_000);
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
});
afterEach(() => vi.unstubAllGlobals());

async function open(text = "t-utrecht", wrap?: (s: AppServices) => AppServices, native = false) {
  const base = createMockServices({ latencyMs: 0, native });
  const services = wrap ? wrap(base) : base;
  const inspect = vi.fn(services.inspect);
  const history = createMemoryHistory({ initialEntries: [`/read/${text}`] });
  render(<App services={{ ...services, inspect }} history={history} />);
  await waitFor(() => expect(document.querySelector(".scroll-flow .k-tok")).not.toBeNull(), SLOW);
  return { inspect };
}
const isOpen = () => screen.queryByRole("heading", { level: 2, name: /trein/ }) !== null;
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
/** A finger down on the word and up again after `ms`, with the click a browser then sends. */
async function press(el: HTMLElement, ms: number) {
  const at = { bubbles: true, isPrimary: true, button: 0, pointerId: 1, pointerType: "touch" };
  const send = (name: string) => {
    const e = new MouseEvent(name, at);
    for (const [k, v] of Object.entries(at))
      if (!(k in e)) Object.defineProperty(e, k, { value: v });
    fireEvent(el, e);
  };
  send("pointerdown");
  await wait(ms);
  send("pointerup");
  fireEvent.click(el);
}

describe("the word card over the text", () => {
  it("a hold on a word with the card open selects it, with no lookup", async () => {
    fakePhoneSheet();
    const { inspect } = await open();
    await userEvent.click(flowWord("trein"));
    await waitFor(() => expect(isOpen()).toBe(true), SLOW);
    expect(inspect).toHaveBeenCalledTimes(1);
    await press(flowWord("neemt"), LONG_PRESS_MS + 50);
    expect(await screen.findByRole("dialog", { name: "Selection" }, SLOW)).toBeInTheDocument();
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it("Ctrl and a click on a word of Side by side opens the Sentence tab; its English colors the pair", async () => {
    await open("t-regen");
    await userEvent.click(await screen.findByRole("tab", { name: "Side by side" }, SLOW));
    const side = (lang: string, text: string) =>
      [...document.querySelectorAll<HTMLElement>(`[data-side="${lang}"]`)].find(
        (el) => el.textContent === text,
      )!;
    await waitFor(() => expect(side("en", "stayed")).toBeTruthy(), SLOW);
    await userEvent.click(side("nl", "binnen"));
    const tab = (name: string) => screen.findByRole("tab", { name }, SLOW);
    expect(await tab("Word")).toHaveAttribute("aria-selected", "true");
    fireEvent.click(side("nl", "bleven"), { ctrlKey: true });
    await waitFor(async () =>
      expect(await tab("Sentence")).toHaveAttribute("aria-selected", "true"),
    );
    fireEvent.click(side("en", "stayed"));
    expect(side("nl", "bleven")).toHaveAttribute("data-pc", "1");
    expect(await tab("Sentence")).toHaveAttribute("aria-selected", "true");
  });
});
