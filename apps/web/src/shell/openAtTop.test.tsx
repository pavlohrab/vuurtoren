/** A page that a link opens starts at its top, not where the page before was scrolled to. */
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { demo, renderApp } from "../screens/today/testKit.js";

const slow = { timeout: 8000 };
const content = () => document.getElementById("content")!;
const main = () => screen.getByRole("navigation", { name: "Main" });
const title = (name: string) => screen.findByRole("heading", { level: 1, name }, slow);

it("Progress and Your route open at their top, and Back keeps the place", async () => {
  const user = userEvent.setup();
  const { history } = renderApp("/", demo({ day: "normal" }));
  const link = await screen.findByRole("link", { name: "Open Progress" }, slow);
  content().scrollTop = 64;
  await user.click(link);
  await title("Progress");
  await waitFor(() => expect(content().scrollTop).toBe(0));

  content().scrollTop = 40;
  await user.click(await screen.findByRole("link", { name: /^Your route/ }, slow));
  await title("Your route");
  await waitFor(() => expect(content().scrollTop).toBe(0));

  content().scrollTop = 30;
  act(() => history.back());
  await title("Progress");
  expect(content().scrollTop).toBe(40);
});

it("every page opens at its top, and each step back stands where the person was", async () => {
  const user = userEvent.setup();
  const { history } = renderApp("/grammar", demo({ day: "normal" }));
  await title("Grammar");
  content().scrollTop = 300;
  await user.click(within(main()).getByRole("link", { name: "Library" }));
  await title("Library");
  await waitFor(() => expect(content().scrollTop).toBe(0));
  content().scrollTop = 200;
  await user.click(within(main()).getByRole("link", { name: "Practice" }));
  await title("Practice");
  await waitFor(() => expect(content().scrollTop).toBe(0));

  act(() => history.back());
  await title("Library");
  await waitFor(() => expect(content().scrollTop).toBe(200));
  act(() => history.back());
  await title("Grammar");
  await waitFor(() => expect(content().scrollTop).toBe(300));
});

it("a page of Settings opens at its top, and the search of a page moves nothing", async () => {
  const { history } = renderApp("/settings?section=words", demo({ day: "normal" }));
  await screen.findByRole("navigation", { name: "Settings sections" }, slow);
  content().scrollTop = 120;
  act(() => history.push("/settings?section=data"));
  await screen.findByRole("region", { name: "This app" }, slow);
  await waitFor(() => expect(content().scrollTop).toBe(0));

  act(() => history.push("/progress"));
  await title("Progress");
  content().scrollTop = 150;
  act(() => history.replace("/progress?from=more"));
  await waitFor(() => expect(history.location.search).toContain("more"));
  await act(async () => {});
  expect(content().scrollTop).toBe(150);
});
