/** Library: selection, search, Back, Esc, the dialogs' focus and texts being added. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import { textImports } from "../services/textImports.js";
import type { AppServices, TextListItem } from "../services/types.js";
import { closeTopmost } from "../shell/backStack.js";

afterEach(() => {
  localStorage.clear();
  for (const j of textImports.list()) textImports.remove(j.id);
});

function show(patch: (base: AppServices) => Partial<AppServices> = () => ({})) {
  const base = createMockServices({ latencyMs: 0 });
  const services: AppServices = { ...base, ...patch(base) };
  const view = render(
    <App services={services} history={createMemoryHistory({ initialEntries: ["/library"] })} />,
  );
  return { services, user: userEvent.setup(), ...view };
}
type User = ReturnType<typeof userEvent.setup>;

const toRead = () => screen.findByRole("region", { name: "To read" }, { timeout: 5000 });
const bar = () => screen.queryByRole("region", { name: "Selection" });
/** The tools open, selecting, the named covers of To read selected. */
async function select(user: User, ...titles: string[]) {
  const shelf = await toRead();
  await user.click(screen.getByRole("button", { name: "Search, sort and select" }));
  await user.click(screen.getByRole("button", { name: "Select texts" }));
  for (const name of titles) await user.click(within(shelf).getByRole("button", { name }));
}
const field = () => screen.getByRole("searchbox", { name: "Search" });
/** The list is read again, as after a sync: a text saved elsewhere asks for it. */
const readAgain = () =>
  act(async () => {
    textImports
      .start({ kind: "paste", content: "Elders." }, (_i, hooks) => {
        hooks.onSaved("t-elders");
        return Promise.resolve("t-elders");
      })
      .done.catch(() => {});
  });

describe("one thing at a time", () => {
  it("Esc in the search field empties the search and keeps the selection", async () => {
    const { user } = show();
    await select(user, "Het weer");
    await user.type(field(), "markt");
    await user.keyboard("{Escape}");
    expect(field()).toHaveValue("");
    expect(within(bar()!).getByRole("status")).toHaveTextContent("1 text");
  });

  it("Back ends the selection, then the search and its tools", async () => {
    const { user } = show();
    await select(user, "Het weer");
    await user.type(field(), "markt");
    act(() => void closeTopmost());
    expect(bar()).toBeNull();
    expect(field()).toHaveValue("markt");
    act(() => void closeTopmost());
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(closeTopmost()).toBe(false);
  });
});

describe("selection and tools", () => {
  it("does not count or move a text a sync deleted", async () => {
    const gone = new Set<string>();
    const { user, services } = show((base) => ({
      listTexts: async () => (await base.listTexts()).filter((t) => !gone.has(t.id)),
    }));
    await select(user, "Het weer", "Op de markt");
    gone.add("t-weer");
    await readAgain();
    await waitFor(() => expect(within(bar()!).getByRole("status")).toHaveTextContent(/^1 text$/));
    await user.click(within(bar()!).getByRole("button", { name: "Move to a shelf" }));
    const dialog = await screen.findByRole("dialog", { name: "Move 1 text to" });
    await user.type(within(dialog).getByLabelText("New shelf"), "Stories");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(async () => expect((await services.shelves())[0]?.textIds).toEqual(["t-markt"]));
  });

  it("keeps the tools when All texts was stored and Shelves is pressed", async () => {
    localStorage.setItem("vuurtoren.library.view", "all");
    const { user } = show();
    await user.click(await screen.findByRole("tab", { name: "Shelves" }, { timeout: 5000 }));
    expect(screen.getByRole("tab", { name: "Shelves" })).toHaveFocus();
  });

  it("a cover dropped on New shelf lands on the new shelf", async () => {
    const { user, services } = show();
    await toRead();
    const data: Record<string, string> = {};
    const dataTransfer = {
      setData: (k: string, v: string) => void (data[k] = v),
      getData: (k: string) => data[k] ?? "",
      get types() {
        return Object.keys(data);
      },
    };
    fireEvent.dragStart(within(await toRead()).getByRole("link", { name: "Het weer" }), {
      dataTransfer,
    });
    fireEvent.drop(screen.getByRole("button", { name: /New shelf/ }), { dataTransfer });
    const dialog = await screen.findByRole("dialog", { name: "New shelf" });
    await user.type(within(dialog).getByLabelText("Name"), "Nieuws");
    await user.click(within(dialog).getByRole("button", { name: "Create shelf" }));
    await waitFor(async () => expect((await services.shelves())[0]?.textIds).toEqual(["t-weer"]));
  });

  it("a shelf chip ends a search", async () => {
    const { user } = show();
    await toRead();
    await user.click(screen.getByRole("button", { name: "Search, sort and select" }));
    await user.type(field(), "markt");
    await user.click(
      within(screen.getByRole("navigation", { name: "Shelves" })).getByRole("button", {
        name: /To read/,
      }),
    );
    expect(field()).toHaveValue("");
    expect(await toRead()).toBeInTheDocument();
  });
});

describe("Rename and Edit details from a menu", () => {
  it.each([
    ["Menu of Het weer", "Edit details", "Title"],
    ["Shelf Nieuws", "Rename", "Name"],
  ])("%s, %s: the field has the focus", async (menu, item, label) => {
    const { user, services } = show();
    await services.createShelf("Nieuws", []);
    await toRead();
    await user.click(await screen.findByRole("button", { name: menu }));
    await user.click(await screen.findByRole("menuitem", { name: item }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByLabelText(label)).toHaveFocus());
  });
});

describe("a text being added is in one place", () => {
  const paste = { kind: "paste", content: "Nieuw verhaal.", title: "Nieuw verhaal" } as const;
  const row = () => screen.queryByRole("list", { name: "Texts being added" });
  const cover = () => screen.queryAllByRole("link", { name: "Nieuw verhaal" }).length;

  /** A list that has the new text once `saved`, and answers only when `open` is called. */
  function slowList() {
    const state = { saved: false, held: false };
    let waiting: (() => void)[] = [];
    const patch = (base: AppServices) => ({
      listTexts: async () => {
        const list = await base.listTexts();
        const added: TextListItem[] = state.saved
          ? [{ ...list.find((t) => t.id === "t-weer")!, id: "t-new", title: "Nieuw verhaal" }]
          : [];
        if (state.held) await new Promise<void>((r) => waiting.push(r));
        return [...list, ...added];
      },
    });
    const open = () => {
      state.held = false;
      for (const r of waiting) r();
      waiting = [];
    };
    return { state, patch, open };
  }

  /** An import that saves, then waits to be finished. */
  function importing() {
    const at = { save: () => {}, finish: () => {} };
    const job = textImports.start(paste, (_i, hooks) => {
      return new Promise<string>((resolve) => {
        at.save = () => hooks.onSaved("t-new");
        at.finish = () => resolve("t-new");
      });
    });
    return { ...at, at, done: job.done };
  }

  it("saved and not finished: the row stays until the list has it, then only the cover", async () => {
    const list = slowList();
    const job = importing();
    show(list.patch);
    await toRead();
    list.state.saved = true;
    list.state.held = true;
    act(() => job.at.save());
    expect(row()).not.toBeNull();
    expect(cover()).toBe(0);
    act(() => list.open());
    await waitFor(() => expect(cover()).toBe(1));
    expect(row()).toBeNull();
  });

  it("finished with a slow list: no moment in neither place", async () => {
    const list = slowList();
    const job = importing();
    show(list.patch);
    await toRead();
    list.state.saved = true;
    list.state.held = true;
    await act(async () => {
      job.at.save();
      job.at.finish();
      await job.done;
    });
    expect(row()).not.toBeNull();
    expect(cover()).toBe(0);
    act(() => list.open());
    await waitFor(() => expect(cover()).toBe(1));
    expect(row()).toBeNull();
  });

  it("finished while the page was closed: the row stands until the list is read", async () => {
    const list = slowList();
    const job = importing();
    list.state.saved = true;
    await act(async () => {
      job.at.save();
      job.at.finish();
      await job.done;
    });
    list.state.held = true;
    show(list.patch);
    await waitFor(() => expect(row()).not.toBeNull(), { timeout: 5000 });
    act(() => list.open());
    await waitFor(() => expect(cover()).toBe(1), { timeout: 5000 });
    expect(row()).toBeNull();
  });

  it("an import that fails keeps its row, and no cover", async () => {
    textImports.start(paste, () => Promise.reject(new Error("no"))).done.catch(() => {});
    show();
    await toRead();
    await waitFor(() => expect(row()).toHaveTextContent("This text could not be added."));
    expect(cover()).toBe(0);
  });

  it("an import that waits for a check keeps its row, and no cover", async () => {
    textImports.start(paste, async (_i, hooks) => {
      await hooks.review({ pages: [] } as never);
      return new Promise<string>(() => {});
    });
    show();
    await toRead();
    await waitFor(() => expect(row()).toHaveTextContent("Check this text"));
    expect(cover()).toBe(0);
  });
});
