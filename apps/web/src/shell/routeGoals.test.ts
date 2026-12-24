import { STOPS } from "@app/core";
import { describe, expect, it } from "vitest";
import type { RouteView } from "../services/types.js";
import { stopsOf } from "./routeGoals.js";

describe("the stops of the route", () => {
  it("a level that was skipped is not lit", () => {
    // Started at B1: A1 was reached once, A2 never.
    const stops = STOPS.map((stop, i) => ({ stop, reachedAt: i === 0 ? 1 : null }));
    const view = { state: { place: "B1", stops } } as unknown as RouteView;
    const looks = Object.fromEntries(stopsOf(view).map((s) => [s.stop, s.look]));
    expect(looks).toMatchObject({ A1: "lit", A2: "past", B1: "next", B2: "later" });
  });
});
