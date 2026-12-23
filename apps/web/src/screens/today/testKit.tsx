/** What the tests of Today's page share. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render } from "@testing-library/react";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices, TodayView } from "../../services/types.js";

type Day = NonNullable<Parameters<typeof createMockServices>[0]>["day"];

export const demo = (p: { mode?: "connected"; day?: Day } = {}) =>
  createMockServices({
    latencyMs: 0,
    native: p.mode !== "connected",
    ...(p.day ? { day: p.day } : {}),
  });

export const viewOf = async (day: Day): Promise<TodayView> => (await demo({ day }).today())!;

export function renderApp(url: string, services: AppServices) {
  const history = createMemoryHistory({ initialEntries: [url] });
  render(<App services={services} history={history} />);
  return {
    history,
    /** The app goes to the back and comes to the front again. */
    hideAndShow: () => act(async () => void document.dispatchEvent(new Event("visibilitychange"))),
  };
}
