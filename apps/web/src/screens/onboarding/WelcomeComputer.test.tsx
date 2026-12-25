/** The first questions on a computer: beside the map, and by the keyboard. */
import { createMemoryHistory } from "@tanstack/react-router";
import { configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { LanguageProfile } from "@app/core";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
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
  expect(notes()).toEqual(["9 to 21 months"]);
  // One step further. jsdom moves no slider by its arrows.
  const slider = screen.getByRole<HTMLInputElement>("slider");
  fireEvent.change(slider, { target: { value: String(Number(slider.value) + 1) } });
  expect(notes()).toEqual(["6 to 12 months", "12 to 26 months"]);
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
