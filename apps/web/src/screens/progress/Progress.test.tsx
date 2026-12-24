import { createMemoryHistory } from "@tanstack/react-router";
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";

const open = (over: Partial<AppServices> = {}, address = "/progress") => {
  const services = { ...createMockServices({ latencyMs: 0, native: true }), ...over };
  const history = createMemoryHistory({ initialEntries: [address] });
  render(<App services={services} history={history} />);
  return { services, history };
};
const never = () => new Promise<never>(() => {});

describe("Progress", () => {
  it("holds boxes for its parts while they load", async () => {
    open({ learnerSummary: never, activity: never, activityWeeks: never, route: never });
    await waitFor(() =>
      expect(document.querySelectorAll(".progress .k-skeleton").length).toBeGreaterThan(1),
    );
  });
});
