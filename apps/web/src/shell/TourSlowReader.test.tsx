/** The walkthrough on a slow phone: the reader's code comes in late (a file of its own, so that
 * no other test has loaded it). */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import { startTour } from "./Tour.js";

const code = vi.hoisted(() => {
  let arrive = () => {};
  const here = new Promise<void>((done) => (arrive = done));
  return { asked: false, here, arrive: () => arrive() };
});
vi.mock("../screens/ReaderPage.js", async (original) => {
  code.asked = true;
  await code.here;
  return original();
});

it("waits for the reader's code, then starts on its first step", async () => {
  // jsdom has no layout: every element gets a small box, so the tour finds its targets.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 10, y: 10, width: 40, height: 20 }),
  );
  vi.useFakeTimers({ shouldAdvanceTime: true });
  render(
    <App
      services={createMockServices({ latencyMs: 0 })}
      history={createMemoryHistory({ initialEntries: ["/"] })}
    />,
  );
  await screen.findByRole("heading", { level: 1, name: "Today" });
  act(() => startTour());
  await waitFor(() => expect(code.asked).toBe(true), { timeout: 9000 });
  // A step without its target is passed over after 3 s. The story's are not missing yet.
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(screen.queryByRole("dialog")).toBeNull();
  code.arrive();
  await screen.findByRole("dialog", {}, { timeout: 9000 });
  expect(screen.getByText("1 of 10")).toBeInTheDocument();
}, 30_000);
