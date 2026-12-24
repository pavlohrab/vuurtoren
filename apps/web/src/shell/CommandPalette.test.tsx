import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";

/** A page with a top bar, which has the button. */
function setup(path = "/grammar") {
  const services = createMockServices({ latencyMs: 0 });
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

async function openPalette(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Open command palette" }));
  return screen.findByRole("dialog", { name: "Command palette" });
}

describe("command palette", () => {
  it("offers actions, Exam among the pages, and texts", async () => {
    const { user, history } = setup();
    const dialog = await openPalette(user);
    expect(within(dialog).getByRole("option", { name: "Add text" })).toBeInTheDocument();
    expect(within(dialog).getByRole("option", { name: "Start lesson" })).toBeInTheDocument();
    expect(within(dialog).getByRole("option", { name: "Exam" })).toBeInTheDocument();
    expect(await within(dialog).findByRole("option", { name: "Het weer" })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("option", { name: "Start lesson" }));
    // Words in Anki in this demo: a lesson by choice.
    await waitFor(() => expect(history.location.pathname).toBe("/practice"));
  });

  it.each([
    ["normal", "/lesson"],
    ["done", "/lesson"],
  ] as const)("Start lesson on the %s day opens %s", async (day, path) => {
    const services = createMockServices({ latencyMs: 0, native: true, day });
    // A page that has not read the day.
    const history = createMemoryHistory({ initialEntries: ["/grammar"] });
    render(<App services={services} history={history} />);
    const user = userEvent.setup();
    const dialog = await openPalette(user);
    await user.click(within(dialog).getByRole("option", { name: "Start lesson" }));
    await waitFor(() => expect(history.location.pathname).toBe(path));
    if (path === "/lesson")
      expect(await screen.findByRole("region", { name: "Exercise" })).toBeVisible();
  });

  it("finds a word as you type and opens it in Words", async () => {
    const { user, services, history } = setup();
    const [word] = await services.words({ limit: 1 });
    const dialog = await openPalette(user);
    await user.type(within(dialog).getByRole("combobox"), word!.key);
    const option = await within(dialog).findByRole("option", {
      name: new RegExp(`(^|\\s)${word!.key}( ·|$)`),
    });
    await user.click(option);
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
    expect(history.location.search).toContain(`word=${word!.key}`);
  });
  it("focus goes to the search on open and back to the trigger on close", async () => {
    const { user } = setup();
    const trigger = await screen.findByRole("button", { name: "Open command palette" });
    await openPalette(user);
    expect(screen.getByRole("combobox")).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  });
  it("a chosen entry that opens a screen leaves focus there, not on the trigger", async () => {
    const { user, history } = setup();
    const trigger = await screen.findByRole("button", { name: "Open command palette" });
    await openPalette(user);
    await user.type(screen.getByRole("combobox"), "Start lesson");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(history.location.pathname).toBe("/practice"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(trigger).not.toHaveFocus();
    // The lesson it started has no menus. After it, closed without a choice, it still goes back
    // to the trigger.
    await user.click(await screen.findByRole("button", { name: "Close the lesson" }));
    const again = await screen.findByRole("button", { name: "Open command palette" });
    await openPalette(user);
    await user.keyboard("{Escape}");
    await waitFor(() => expect(again).toHaveFocus());
  });
});
