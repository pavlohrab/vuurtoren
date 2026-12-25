/** The end of a text: the way back has the icon that the menu has for the same place. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import { layout } from "./testLayout.js";

beforeEach(() => {
  sessionStorage.clear();
  layout("computer");
});
afterEach(() => vi.unstubAllGlobals());

const iconOf = (link: HTMLElement) => link.querySelector("svg")!.getAttribute("class");

it.each([
  ["/", "Today", "Today"],
  ["/library", "Library", "Library"],
  ["/words", "Words", "Words"],
  ["/practice", "Practice", "Practice"],
  ["/progress", "Progress", "Progress"],
  // The menu marks Progress on Your route.
  ["/route", "Your route", "Progress"],
  ["/grammar/er", "Grammar", "Grammar"],
  ["/exam", "Exam", "Exam"],
  ["/courses", "Courses", "Courses"],
  ["/talk", "Talk", "Talk"],
  ["/settings", "Settings", "Settings"],
])("from %s", async (from, name, inMenu) => {
  const history = createMemoryHistory({ initialEntries: [from] });
  const services = createMockServices({ latencyMs: 0 });
  render(<App services={services} history={history} />);
  const menu = await screen.findByRole("navigation", { name: "Main" });
  const place = await within(menu).findByRole("link", { name: new RegExp(`^${inMenu}`) });
  const icon = iconOf(place);
  await waitFor(() => expect(screen.getAllByRole("heading").length).toBeGreaterThan(0));
  act(() => history.push("/read/t-utrecht?done=1"));
  const label = await screen.findByText(`Back to ${name}`, { selector: ".k-row-title" });
  expect(iconOf(label.closest("a")!)).toBe(icon);
});
