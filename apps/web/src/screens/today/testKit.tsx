/** What the tests of Today's page share. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render } from "@testing-library/react";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices, TodayView } from "../../services/types.js";

type Day = NonNullable<Parameters<typeof createMockServices>[0]>["day"];

export function demo(p: { mode?: "connected"; day?: Day; daysInARow?: boolean } = {}) {
  const services = createMockServices({
    latencyMs: 0,
    native: p.mode !== "connected",
    ...(p.day ? { day: p.day } : {}),
  });
  if (p.daysInARow === false) void services.saveSettings({ daysInARow: false });
  return services;
}

export const viewOf = async (day: Day): Promise<TodayView> => (await demo({ day }).today())!;

type Part = TodayView["parts"][number];
/** A part of the day for the beam: how many it has, how many are done, and its seconds. */
export function partOf(
  kind: Part["kind"],
  total: number,
  done = 0,
  over: Partial<Part> = {},
): Part {
  const pace = kind === "cards" ? 12 : 40;
  const holds = { cards: 0, newWords: 0, exercises: 0, checks: 0, grammar: 0, from: null };
  const held = (n: number) => ({ ...holds, [kind === "cards" ? "cards" : "sentences"]: n });
  return {
    kind,
    total,
    done,
    seconds: total * pace,
    secondsLeft: (total - done) * pace,
    holds: held(total),
    left: held(total - done),
    ...over,
  };
}

export function renderApp(url: string, services: AppServices) {
  const history = createMemoryHistory({ initialEntries: [url] });
  render(<App services={services} history={history} />);
  return {
    history,
    /** The app goes to the back and comes to the front again. */
    hideAndShow: () => act(async () => void document.dispatchEvent(new Event("visibilitychange"))),
  };
}
