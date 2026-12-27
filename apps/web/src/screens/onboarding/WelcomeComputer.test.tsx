/** The first questions on a computer: beside the map, and by the keyboard. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { LanguageProfile } from "@app/core";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { installScreenKeyboard } from "../../platform/screenKeyboard.js";
import { PHONE } from "../../shell/isComputer.js";

configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 30_000 });
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

function open() {
  const base = createMockServices({ latencyMs: 0 });
  let saved: LanguageProfile | null = null;
  const services = {
    ...base,
    languageProfile: async () => saved,
    saveLanguageProfile: async (p: LanguageProfile) => {
      saved = p;
      await base.saveLanguageProfile(p);
    },
  };
  render(
    <App services={services} history={createMemoryHistory({ initialEntries: ["/welcome"] })} />,
  );
  return userEvent.setup();
}
const title = (name: string) => screen.findByRole("heading", { level: 1, name });
const looks = () =>
  [...document.querySelectorAll(".ob-map .cm-tower")].map((t) => t.getAttribute("data-look"));
const notes = () => [...document.querySelectorAll(".ob-map .cm-note")].map((t) => t.textContent);

it("the whole way with the arrows and Enter, and the map follows", async () => {
  const user = open();
  await waitFor(async () => expect(await title("Do you use Anki?")).toHaveFocus());
  const map = document.querySelector(".ob-map");
  expect(looks()).toEqual(["next", "later", "later", "later"]);
  await user.keyboard("{ArrowRight}");
  expect(screen.getByRole("button", { name: "Yes" })).toHaveFocus();
  await user.keyboard("{ArrowRight}{Enter}");

  expect(await title("How much Dutch do you know?")).toHaveFocus();
  // No answer to go on with: Enter on the title does nothing.
  await user.keyboard("{Enter}{ArrowDown}{ArrowDown}");
  expect(screen.getByRole("button", { name: /^I can read short texts/ })).toHaveFocus();
  await user.keyboard("{Enter}");

  expect(await title("How many minutes a day do you want to study at most?")).toHaveFocus();
  expect(looks()).toEqual(["past", "next", "later", "later"]);
  expect(notes()).toEqual(["10 to 22 months"]);
  // One step further. jsdom moves no slider by its arrows.
  const slider = screen.getByRole<HTMLInputElement>("slider");
  fireEvent.change(slider, { target: { value: String(Number(slider.value) + 1) } });
  expect(notes()).toEqual(["7 to 14 months", "14 to 32 months"]);
  (await title("How many minutes a day do you want to study at most?")).focus();
  await user.keyboard("{Enter}");

  expect(await title("Start with the most common A2 words?")).toHaveFocus();
  expect(notes()).toEqual([]);
  // Back keeps the answer, and so does the map.
  await user.click(screen.getByRole("button", { name: "Back" }));
  await user.click(screen.getByRole("button", { name: "Back" }));
  await title("How much Dutch do you know?");
  expect(screen.getByRole("button", { name: /^I can read short texts/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  expect(looks()).toEqual(["past", "next", "later", "later"]);
  // One map from the first question on.
  expect(document.querySelector(".ob-map")).toBe(map);
});

it("the map stands where the 20 words put you, also after another answer", async () => {
  const user = open();
  await user.click(await screen.findByRole("button", { name: "No" }));
  await user.click(await screen.findByRole("button", { name: /^I am starting/ }));
  await title("How many minutes a day do you want to study at most?");
  await user.click(screen.getByRole("button", { name: "Back" }));
  await user.click(await screen.findByRole("button", { name: "Check my level with 20 words" }));
  await title("Check your level");
  for (let i = 0; i < 20; i++)
    await user.click(await screen.findByRole("button", { name: "I know it" }));
  const band = /around (A\d|B\d)/.exec((await screen.findByText(/around/)).textContent!)![1]!;
  expect(band).not.toBe("A1");
  expect(looks().indexOf("next")).toBe(["A1", "A2", "B1", "B2"].indexOf(band));
});

it("a tablet's keyboard moves nothing: the page keeps the height it had", async () => {
  const size = { width: 800, height: 1180 };
  const root = document.documentElement;
  vi.spyOn(root, "clientWidth", "get").mockImplementation(() => size.width);
  vi.spyOn(root, "clientHeight", "get").mockImplementation(() => size.height);
  const stop = installScreenKeyboard();
  open();
  await title("Do you use Anki?");
  const shell = document.querySelector<HTMLElement>(".ob-shell")!;
  const field = document.body.appendChild(document.createElement("input"));
  const resize = (height: number) =>
    act(() => {
      size.height = height;
      window.dispatchEvent(new Event("resize"));
    });
  expect(shell.style.getPropertyValue("--full")).toBe("");
  act(() => field.focus());
  resize(760);
  expect(shell.style.getPropertyValue("--full")).toBe("1180px");
  // The window is wider than high now, and the tablet is still upright.
  expect(shell).toHaveAttribute("data-upright");
  resize(1180);
  expect(shell.style.getPropertyValue("--full")).toBe("");
  expect(shell).not.toHaveAttribute("data-upright");
  field.remove();
  stop();
});

it("a phone has no map, and the arrows stay the page's", async () => {
  const real = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation((q) =>
    q === PHONE ? { ...real(q), matches: true } : real(q),
  );
  const user = open();
  const h1 = await title("Do you use Anki?");
  expect(document.querySelector(".ob-map, [data-frame]")).toBeNull();
  h1.focus();
  await user.keyboard("{ArrowRight}");
  expect(h1).toHaveFocus();
});

it("Try a lesson brings the button that goes on into a low window", async () => {
  const shown: Element[] = [];
  const real = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (this: Element) {
    shown.push(this);
  };
  try {
    localStorage.setItem("vuurtoren.onboarding", JSON.stringify({ step: "practise" }));
    const user = open();
    await title("Try a lesson");
    await waitFor(() => expect(document.querySelector(".ob-practice .ex-choice")).not.toBeNull());
    await user.click(document.querySelector(".ob-practice .ex-choice")!);
    const go = await screen.findByRole("button", { name: /^Continue/ });
    expect(shown.at(-1)).toBe(go);
  } finally {
    Element.prototype.scrollIntoView = real;
  }
});
