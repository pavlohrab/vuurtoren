/** The lighthouse on Today after days away: its stages, how it is repaired, and the note. */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Weather } from "../../services/todayTypes.js";
import { Beam } from "./Beam.js";
import { Lighthouse } from "./Lighthouse.js";
import { demo, renderApp, viewOf, partOf } from "./testKit.js";
import { coneLevel, drawnOf, layersOf } from "./weathering.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const LIT = "The lighthouse is lit again.";
const NOTE =
  "While you were away, the lighthouse weathered. Your flashcards and lessons repair it, one part at a time.";
const AWAY = /^You were away for/;
const weather = (w: Partial<Weather> = {}): Weather => ({
  stage: 3,
  lit: false,
  days: 16,
  note: false,
  ...w,
});
const litAgain = weather({ stage: 0, lit: true });
const never = () => new Promise<never>(() => {});
const start = () => screen.findByRole("link", { name: "Continue" });
const tower = () => document.querySelector<SVGElement>(".td-plate .td-lh")!;
/** The layers that show some of their pieces. */
const shown = (el: Element = tower()) =>
  [
    ...new Set([...el.querySelectorAll("[data-on]")].map((p) => p.getAttribute("data-layer"))),
  ].sort();

describe("the layers", () => {
  it.each([1, 2, 3] as const)("stage %i has more layers than the one before", (stage) =>
    expect(layersOf(stage).length).toBeGreaterThan(layersOf((stage - 1) as 0 | 1 | 2).length),
  );

  it("each lesson takes the mock's layers away, and the last one lights the lamp", () => {
    const off = (days: number, stage: Weather["stage"], lit = false) =>
      drawnOf(weather({ days, stage, lit }))!.off.join(" ");
    expect(off(16, 3)).toBe("");
    expect(off(16, 2)).toBe("mist ivy");
    expect(off(16, 1)).toBe("mist ivy moss");
    expect(off(16, 0)).toBe("mist ivy moss rust");
    expect(off(16, 0, true)).toBe("mist ivy moss rust glass light");
    expect(off(9, 2)).toBe("");
    expect(off(9, 1)).toBe("moss");
    expect(off(9, 0)).toBe("moss rust");
    expect(off(5, 1)).toBe("");
    expect(off(5, 0)).toBe("moss");
    expect(off(5, 0, true)).toBe("moss glass light");
  });

  it("what is left of a longer break before this one still stands", () => {
    expect(drawnOf(weather({ days: 4, stage: 2 }))).toEqual({ stage: 2, off: [] });
  });

  it("no weather draws nothing", () => {
    expect(drawnOf(null)).toBeNull();
  });

  it("the beam gets steadier with each lesson, as in the mock", () => {
    expect(coneLevel(null)).toBe(1);
    expect([2, 1, 0].map((s) => coneLevel(weather({ stage: s as 0 | 1 | 2 })))).toEqual([
      0.6, 0.75, 0.9,
    ]);
    expect(coneLevel(litAgain)).toBe(1);
  });
});

describe("the drawing", () => {
  it("is not read aloud, and has only the layers that are left", () => {
    const { container, rerender } = render(<Lighthouse weather={weather()} lit={false} />);
    const svg = container.querySelector("svg")!;
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(shown(svg)).toEqual(["glass", "ivy", "light", "mist", "moss", "rust"]);
    rerender(<Lighthouse weather={weather({ stage: 1 })} lit={false} />);
    expect(shown(svg)).toEqual(["glass", "light", "rust"]);
    rerender(<Lighthouse weather={litAgain} lit />);
    expect(shown(svg)).toEqual([]);
    expect(container.querySelector(".td-lh-fire")).not.toBeNull();
  });

  it("without weather it is the lighthouse of any day", () => {
    const { container } = render(<Lighthouse weather={null} lit={false} />);
    expect(container.querySelector("[data-layer], [data-wx]")).toBeNull();
  });

  it("two lighthouses on one page each have a cut of their own", () => {
    const { container } = render(
      <>
        <Lighthouse weather={weather()} lit={false} />
        <Lighthouse weather={weather()} lit={false} />
      </>,
    );
    const ids = [...container.querySelectorAll("clipPath")].map((c) => c.id);
    expect(new Set(ids).size).toBe(2);
    for (const id of ids)
      expect(container.querySelector(`[clip-path="url(#${id})"]`)).not.toBeNull();
  });

  it("the mist moves only at stage 3, while the page is seen and movement is allowed", () => {
    const { container, rerender } = render(<Lighthouse weather={weather()} lit={false} />);
    const moves = () => container.querySelector("[data-drift]") !== null;
    expect(moves()).toBe(true);
    const see = (state: string) => {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue(state as "hidden");
      act(() => void document.dispatchEvent(new Event("visibilitychange")));
    };
    see("hidden");
    expect(moves()).toBe(false);
    see("visible");
    expect(moves()).toBe(true);
    rerender(<Lighthouse weather={weather({ stage: 2 })} lit={false} />);
    expect(moves()).toBe(false);
  });

  it("with less motion the mist stands still", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query.includes("reduced-motion"),
      addEventListener() {},
      removeEventListener() {},
    }));
    const { container } = render(<Lighthouse weather={weather()} lit={false} />);
    expect(container.querySelector("[data-drift]")).toBeNull();
    expect(shown(container)).toContain("mist");
  });
});

it("the beam's light is weaker while some of the weather is left", () => {
  const cone = (w: Weather | null) => {
    const { container } = render(
      <Beam parts={[partOf("cards", 10, 10), partOf("lesson", 10)]} weather={w} />,
    );
    return container.querySelector<HTMLElement>(".td-beam-cone")!.style.opacity;
  };
  expect(cone(weather({ stage: 2 }))).toBe("0.6");
  expect(cone(null)).toBe("");
});

describe("on Today", () => {
  const page = (w: () => Promise<Weather | null>, day: "back" | "normal" | "done" = "back") =>
    renderApp("/", { ...demo({ day }), weather: w });

  it("the card's lighthouse has the stage, and the day's words and numbers are the same", async () => {
    page(async () => weather());
    await start();
    await waitFor(() => expect(shown()).toContain("ivy"));
    expect(screen.getByText(AWAY)).toBeVisible();
    expect(screen.getByRole("button", { name: "55 to practice today" })).toBeVisible();
  });

  it("the weather fails: the lighthouse stands as always", async () => {
    page(async () => {
      throw new Error("x");
    }, "normal");
    expect(await start()).toBeVisible();
    expect(shown()).toEqual([]);
  });

  it("the weather never comes: the lesson can be started", async () => {
    page(never);
    expect(await start()).toBeVisible();
    expect(shown()).toEqual([]);
  });

  it("lit again says so, in the place of the line about the days away", async () => {
    page(async () => litAgain);
    expect(await screen.findByText(LIT)).toBeVisible();
    expect(screen.queryByText(AWAY)).toBeNull();
    expect(tower().querySelector(".td-lh-fire")).not.toBeNull();
  });

  it("a finished day says it too, from its first moment", async () => {
    let answer: (w: Weather) => void = () => {};
    page(() => new Promise((r) => (answer = r)), "done");
    await screen.findByText("Loading Today");
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(screen.queryByRole("heading", { name: "Done for today" })).toBeNull();
    act(() => answer(litAgain));
    const plate = await screen.findByRole("region", { name: "Done for today" });
    expect(within(plate).getByText(LIT)).toBeVisible();
  });

  it("a finished day does not wait for a weather that never comes, and a late line stays out", async () => {
    let answer: (w: Weather) => void = () => {};
    page(() => new Promise((r) => (answer = r)), "done");
    await screen.findByRole("heading", { name: "Done for today" });
    await act(async () => answer(litAgain));
    expect(screen.queryByText(LIT)).toBeNull();
  });

  it("coming back after a lesson, the layer goes from the lighthouse that was there", async () => {
    let now = weather();
    const app = page(async () => now);
    await start();
    await waitFor(() => expect(shown()).toContain("mist"));
    fireEvent.click(screen.getAllByRole("link", { name: "Words" })[0]!);
    await waitFor(() => expect(tower()).toBeNull());
    now = weather({ stage: 2 });
    act(() => app.history.push("/"));
    await start();
    await waitFor(() => expect(shown()).toEqual(["glass", "light", "moss", "rust"]));
    expect(screen.getByText(AWAY)).toBeVisible();
  });

  it("a layer that went on another device goes when the page shows again", async () => {
    let now = weather();
    const app = page(async () => now);
    await start();
    await waitFor(() => expect(shown()).toContain("mist"));
    now = weather({ stage: 1 });
    await app.hideAndShow();
    await waitFor(() => expect(shown()).toEqual(["glass", "light", "rust"]));
  });

  it("with words in Anki the lighthouse beside Move my words weathers and is lit too", async () => {
    let now = weather();
    const app = renderApp("/", { ...demo({ mode: "connected" }), weather: async () => now });
    await screen.findByRole("link", { name: "Move my words" });
    const side = () => document.querySelector(".td-move .td-lh")!;
    await waitFor(() => expect(shown(side())).toContain("ivy"));
    now = litAgain;
    await app.hideAndShow();
    await waitFor(() => expect(shown(side())).toEqual([]));
    expect(side().querySelector(".td-lh-fire")).not.toBeNull();
  });
});

describe("the first-time note", () => {
  it("shows once, and OK closes it for good", async () => {
    const services = demo({ day: "back" });
    renderApp("/", services);
    const note = await screen.findByRole("dialog", { name: NOTE });
    await userEvent.click(within(note).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(screen.queryByText(NOTE)).toBeNull());
    expect((await services.weather())!.note).toBe(false);
    expect(await start()).toBeVisible();
  });

  it("Esc closes it for good too", async () => {
    const services = demo({ day: "back" });
    renderApp("/", services);
    await screen.findByRole("dialog", { name: NOTE });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByText(NOTE)).toBeNull());
    expect((await services.weather())!.note).toBe(false);
  });

  it("stays away when it was seen, and when the lighthouse is lit already", async () => {
    for (const w of [weather(), { ...litAgain, note: true }]) {
      renderApp("/", { ...demo({ day: "back" }), weather: async () => w });
      await start();
      await screen.findAllByText(w.lit ? LIT : AWAY);
      expect(screen.queryByText(NOTE)).toBeNull();
      document.body.innerHTML = "";
    }
  });

  it("closes also when that can't be written down", async () => {
    const weatherNoteSeen = vi.fn(async () => {
      throw new Error("x");
    });
    renderApp("/", { ...demo({ day: "back" }), weatherNoteSeen });
    await userEvent.click(await screen.findByRole("button", { name: "OK" }));
    await waitFor(() => expect(screen.queryByText(NOTE)).toBeNull());
    expect(weatherNoteSeen).toHaveBeenCalledTimes(1);
  });

  it("the back day of the demo has 55 to practice, as the mock", async () => {
    expect((await viewOf("back")).progress.total).toBe(55);
  });
});
