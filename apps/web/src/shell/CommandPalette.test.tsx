import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";

/** The button at the foot of the sidebar: the pages in the new look have no top bar. */
const OPEN = /^Command menu/;

function setup(path = "/grammar") {
  const services = createMockServices({ latencyMs: 0 });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

async function openPalette(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: OPEN }));
  return screen.findByRole("dialog", { name: "Command menu" });
}

describe("command menu", () => {
  it("offers actions, Exam among the pages, and texts", async () => {
    const { user, history } = setup();
    const dialog = await openPalette(user);
    expect(within(dialog).getByRole("option", { name: "Add text" })).toBeInTheDocument();
    expect(within(dialog).getByRole("option", { name: "Practice for today" })).toBeInTheDocument();
    expect(within(dialog).getByRole("option", { name: "Exam" })).toBeInTheDocument();
    expect(await within(dialog).findByRole("option", { name: "Het weer" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("option", { name: "Practice for today" }));
    // Words in Anki in this demo: a lesson by choice.
    await waitFor(() => expect(history.location.pathname).toBe("/practice"));
  });

  it.each([
    ["normal", "/review"],
    ["done", "/lesson"],
  ] as const)("Practice for today on the %s day opens %s", async (day, path) => {
    const services = createMockServices({ latencyMs: 0, native: true, day });
    // A page that has not read the day.
    const history = createMemoryHistory({ initialEntries: ["/grammar"] });
    render(<App services={services} history={history} />);
    const user = userEvent.setup();
    const dialog = await openPalette(user);
    await user.click(within(dialog).getByRole("option", { name: "Practice for today" }));
    await waitFor(() => expect(history.location.pathname).toBe(path));
    if (path === "/review")
      expect(await screen.findByRole("button", { name: /^Show answer/ })).toBeVisible();
    else expect(await screen.findByRole("region", { name: "Exercise" })).toBeVisible();
  });

  it("finds a word as you type and opens it in Words", async () => {
    const { user, services, history } = setup();
    const [word] = await services.words({ limit: 1 });
    const dialog = await openPalette(user);
    await user.type(within(dialog).getByRole("combobox"), word!.key);
    const option = await within(dialog).findByRole("option", {
      name: new RegExp(`(^|\\s)${word!.key}(,|$)`),
    });
    await user.click(option);
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
    expect(history.location.search).toContain(`word=${word!.key}`);
  });
  it("focus goes to the search on open and back to the trigger on close", async () => {
    const { user } = setup();
    const trigger = await screen.findByRole("button", { name: OPEN });
    await openPalette(user);
    expect(screen.getByRole("combobox")).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  });
  it("a chosen entry that opens a screen leaves focus there, not on the trigger", async () => {
    const { user, history } = setup();
    const trigger = await screen.findByRole("button", { name: OPEN });
    await openPalette(user);
    await user.type(screen.getByRole("combobox"), "Practice for today");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(history.location.pathname).toBe("/practice"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(trigger).not.toHaveFocus();
    // The lesson it started has no menus. After it, closed without a choice, it still goes back
    // to the trigger.
    await user.click(await screen.findByRole("button", { name: "Close the lesson" }));
    const again = await screen.findByRole("button", { name: OPEN });
    await openPalette(user);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(again).toHaveFocus());
  });

  const selected = (dialog: HTMLElement) =>
    within(dialog).queryByRole("option", { selected: true })?.textContent;

  it("Enter takes the page whose name, or its first three letters, was typed", async () => {
    const services = createMockServices({ latencyMs: 0, native: true });
    const history = createMemoryHistory({ initialEntries: ["/grammar"] });
    render(<App services={services} history={history} />);
    const user = userEvent.setup();
    const dialog = await openPalette(user);
    await within(dialog).findByRole("option", { name: "Het weer" });
    const input = within(dialog).getByRole("combobox");
    const names = within(within(dialog).getByRole("group", { name: "Go to" }))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(names).toEqual(expect.arrayContaining(["Exam", "Practice", "Settings", "Words"]));
    for (const name of names)
      for (const typed of [name.toLowerCase(), name.slice(0, 3).toLowerCase(), "sett"]) {
        await user.clear(input);
        await user.type(input, typed);
        const want = typed === "sett" ? "Settings" : name;
        // The words come a little after the letters, and must not take the place of the page.
        await act(() => new Promise((r) => setTimeout(r, 200)));
        expect([typed, selected(dialog)]).toEqual([typed, want]);
      }
  });

  it("highlights the first row when the words come later, unless the learner moved it", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const words = services.words.bind(services);
    const [some] = await words({ limit: 1 });
    // "weer" as a word: a better match than the text "Het weer", and it comes after it.
    services.words = async (q) =>
      q?.query ? [{ ...some!, key: "weer", gloss: "again" }] : words(q);
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/grammar"] })} />,
    );
    const user = userEvent.setup();
    const dialog = await openPalette(user);
    await within(dialog).findByRole("option", { name: "Het weer" });
    const input = within(dialog).getByRole("combobox");
    const rows = () => within(dialog).getAllByRole("option");
    const word = () => within(dialog).findByRole("option", { name: /^(de |het )?weer(,|$)/ });
    await user.type(input, "weer");
    expect(selected(dialog)).toBe("Het weer");
    await word();
    await waitFor(() => expect(rows()[0]).toHaveAttribute("aria-selected", "true"));
    expect(selected(dialog)).toMatch(/weer,/);

    // Moved with an arrow before the words came: it stays on that row.
    await user.clear(input);
    await user.type(input, "weer");
    await user.keyboard("{ArrowDown}{ArrowUp}");
    const chosen = selected(dialog);
    await word();
    await act(() => new Promise((r) => setTimeout(r, 200)));
    expect(selected(dialog)).toBe(chosen);
  });

  it("finds a page and a text with a letter left out", async () => {
    const { user } = setup();
    const dialog = await openPalette(user);
    await within(dialog).findByRole("option", { name: "Het weer" });
    const input = within(dialog).getByRole("combobox");
    for (const [typed, want] of [
      ["setings", "Settings"],
      ["het wer", "Het weer"],
    ]) {
      await user.clear(input);
      await user.type(input, typed!);
      await waitFor(() => expect(selected(dialog)).toBe(want));
    }
  });

  it("finds texts and words with capitals, and texts with accents", async () => {
    const { user, services } = setup();
    const [word] = await services.words({ limit: 1 });
    const dialog = await openPalette(user);
    const input = within(dialog).getByRole("combobox");
    await within(dialog).findByRole("option", { name: "Het weer" });
    for (const typed of ["HET WEER", "wéer", "WEE"]) {
      await user.clear(input);
      await user.type(input, typed);
      await waitFor(() => expect([typed, selected(dialog)]).toEqual([typed, "Het weer"]));
    }
    await user.clear(input);
    await user.type(input, word!.key.toUpperCase());
    expect(
      await within(dialog).findByRole("option", {
        name: new RegExp(`(^|\\s)${word!.key}(,|$)`),
      }),
    ).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, "xqzv");
    expect(await within(dialog).findByText("Nothing matches.")).toBeInTheDocument();
  });
});
