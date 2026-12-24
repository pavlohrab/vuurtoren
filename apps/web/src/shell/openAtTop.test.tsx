/** A page that a link opens starts at its top, not where the page before was scrolled to. */
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { demo, renderApp } from "../screens/today/testKit.js";

const slow = { timeout: 8000 };
const content = () => document.getElementById("content")!;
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
  expect(content().scrollTop).toBe(30);
});
