import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ComputerFrameContext, RESULT_RESTS } from "@app/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ServicesProvider } from "../../services/context.js";
import type { BookCheckResult, BookExerciseView } from "../../services/courseTypes.js";
import { createMockServices } from "../../services/mock.js";
import { buzz, play } from "../../practice/feel.js";
import { BookExercise } from "./BookExercise.js";

vi.mock("../../practice/feel.js", async (load) => ({
  ...(await load<typeof import("../../practice/feel.js")>()),
  play: vi.fn(),
  buzz: vi.fn(),
}));

vi.mock("@app/ui", async (original) => ({
  ...(await original<typeof import("@app/ui")>()),
  ExerciseCard: () => null,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const EXERCISE = {
  number: "1",
  type: "gapfill",
  page: 3,
  instruction: "",
  answers: [],
  items: [{ prompt: "De ____ is rood.", answer: "fiets", answerSource: "book", confidence: 1 }],
} as unknown as BookExerciseView;

/** The page with its field filled in; `checked` settles the check that is on its way. */
function open() {
  const waiting: ((r: BookCheckResult) => void)[] = [];
  const checkBookItem = vi.fn(() => new Promise<BookCheckResult>((r) => waiting.push(r)));
  const services = { ...createMockServices({ latencyMs: 0 }), checkBookItem };
  const page = render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider services={services as never}>
        <BookExercise courseId="c" unitN={1} exercise={EXERCISE} onChanged={() => {}} />
      </ServicesProvider>
    </QueryClientProvider>,
  );
  const field = screen.getByRole("textbox", { name: "Answer 1" });
  fireEvent.change(field, { target: { value: "boot" } });
  const checked = () => act(async () => waiting.splice(0).forEach((r) => r({ correct: false })));
  return { page, field, checkBookItem, checked };
}

describe("BookExercise", () => {
  it.each(["field", "button"])("makes no sound after the page was left (%s)", async (from) => {
    const { page, field, checked } = open();
    if (from === "field") fireEvent.keyDown(field, { key: "Enter" });
    else fireEvent.click(screen.getByRole("button", { name: "Check answers" }));
    page.unmount();
    await checked();
    expect(play).not.toHaveBeenCalled();
    expect(buzz).not.toHaveBeenCalled();
  });

  it("counts only the first press of a held Enter in a field", async () => {
    const { field, checkBookItem, checked } = open();
    fireEvent.keyDown(field, { key: "Enter" });
    await checked();
    fireEvent.keyDown(field, { key: "Enter", repeat: true });
    await checked();
    expect(checkBookItem).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("lets a held Enter press Check answers only once", () => {
    open();
    const button = screen.getByRole("button", { name: "Check answers" });
    // fireEvent says false when the press was stopped, so it becomes no click.
    expect(fireEvent.keyDown(button, { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(button, { key: "Enter", repeat: true })).toBe(false);
  });
});

/** Three kinds under each other, as on a unit's page. */
function book(computer: boolean) {
  const base = { page: 3, instruction: "", answers: [], confidence: 1 };
  const item = (prompt: string, answer: string, more = {}) => ({
    ...{ prompt, answer, answerSource: "book", confidence: 1 },
    ...more,
  });
  const exercises = [
    {
      ...base,
      number: 1,
      type: "gapfill",
      items: [item("De ____ is rood.", "fiets"), item("Ik ____ dat ik ____ kom.", "denk|morgen")],
    },
    {
      ...base,
      number: 2,
      type: "sentence-building",
      items: [item("in / woont / Anne", "Anne woont", { chunks: ["woont", "Anne"] })],
    },
    {
      ...base,
      number: 3,
      type: "choice",
      items: [item("Ik ____ Anne.", "ben", { options: ["ben", "bent"] })],
    },
    { ...base, number: 4, type: "open-task", items: [] },
  ] as unknown as BookExerciseView[];
  const checkBookItem = vi.fn(async (): Promise<BookCheckResult> => ({ correct: true }));
  const setBookAnswer = vi.fn(async () => {});
  const services = { ...createMockServices({ latencyMs: 0 }), checkBookItem, setBookAnswer };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider services={services as never}>
        <ComputerFrameContext.Provider value={computer}>
          {exercises.map((e) => (
            <BookExercise key={e.number} courseId="c" unitN={1} exercise={e} onChanged={() => {}} />
          ))}
        </ComputerFrameContext.Provider>
      </ServicesProvider>
    </QueryClientProvider>,
  );
  const field = (name: string) => screen.getByRole("textbox", { name });
  return { user: userEvent.setup(), field, checkBookItem, setBookAnswer };
}

describe("a page of the book by the keyboard, on a computer", () => {
  it("checks with Enter and goes on, from the first field to the notes", async () => {
    const { user, field, checkBookItem } = book(true);
    field("Answer 1").focus();
    await user.keyboard("fiets{Enter}");
    expect(checkBookItem).toHaveBeenLastCalledWith("c", 1, 1, 0, "fiets");
    expect(field("Answer 2, blank 1")).toHaveFocus();
    // A sentence is checked once it is full.
    await user.keyboard("denk{Enter}");
    expect(checkBookItem).toHaveBeenCalledTimes(1);
    expect(field("Answer 2, blank 2")).toHaveFocus();
    await user.keyboard("morgen{Enter}");
    expect(checkBookItem).toHaveBeenLastCalledWith("c", 1, 1, 1, "denk|morgen");
    // The words to place: each press goes to the next one, and the last to the sentence.
    expect(screen.getByRole("button", { name: "woont" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Anne" })).toHaveFocus();
    await user.keyboard("{Backspace}");
    expect(screen.getByRole("button", { name: "woont" })).toHaveFocus();
    await user.tab();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "woont" })).toHaveFocus();
    await user.keyboard("{Enter}{Enter}");
    expect(checkBookItem).toHaveBeenLastCalledWith("c", 1, 2, 0, "Anne woont");
    expect(screen.getByRole("radio", { name: "ben" })).toHaveFocus();
    await user.keyboard(" {Enter}");
    expect(checkBookItem).toHaveBeenLastCalledWith("c", 1, 3, 0, "ben");
    expect(field("Your notes")).toHaveFocus();
  });

  it("goes on from an empty field without a check", async () => {
    const { user, field, checkBookItem } = book(true);
    field("Answer 1").focus();
    await user.keyboard("{Enter}");
    expect(field("Answer 2, blank 1")).toHaveFocus();
    expect(checkBookItem).not.toHaveBeenCalled();
  });

  it("saves a fixed answer with Enter, and Escape leaves it", async () => {
    const { user, field, setBookAnswer } = book(true);
    const menu = screen.getAllByRole("button", { name: "Menu of item 1" })[0]!;
    const openFix = async () => {
      await user.click(menu);
      await user.click(await screen.findByRole("menuitem", { name: "Fix answer…" }));
      await waitFor(() => expect(field("Correct answer")).toHaveFocus());
    };
    await openFix();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: "Correct answer" })).toBeNull();
    await openFix();
    await user.keyboard("en{Enter}");
    await waitFor(() => expect(setBookAnswer).toHaveBeenCalledWith("c", 1, 1, 0, "fietsen"));
  });

  it("keeps the focus in its field on a phone", async () => {
    const { user, field, checkBookItem } = book(false);
    field("Answer 1").focus();
    await user.keyboard("fiets{Enter}");
    expect(checkBookItem).toHaveBeenCalledTimes(1);
    expect(field("Answer 1")).toHaveFocus();
  });
});

type Item = BookExerciseView["items"][number];
const gap = (prompt: string, answer?: string, more: Partial<Item> = {}) =>
  ({ prompt, answer, answerSource: "book", confidence: 1, ...more }) as Item;
const exercise = (number: number, type: string, items: Item[], more = {}) =>
  ({
    ...{ number, type, page: 3, instruction: "", answers: [], items },
    ...more,
  }) as unknown as BookExerciseView;

/** A unit's page with these exercises; each check waits for its `reply`. */
function unit(
  exercises: BookExerciseView[],
  { computer = true, generated = false, fails = false } = {},
) {
  const waiting: ((r: BookCheckResult) => void)[] = [];
  const checkBookItem = vi.fn(() => new Promise<BookCheckResult>((r) => waiting.push(r)));
  const setBookAnswer = vi.fn(async () => {
    if (fails) throw new Error("SQLITE_BUSY");
  });
  const services = { ...createMockServices({ latencyMs: 0 }), checkBookItem, setBookAnswer };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider services={services as never}>
        <ComputerFrameContext.Provider value={computer}>
          {exercises.map((e) => (
            <BookExercise
              key={e.number}
              courseId="c"
              unitN={1}
              exercise={e}
              onChanged={() => {}}
              generated={generated}
            />
          ))}
        </ComputerFrameContext.Provider>
      </ServicesProvider>
    </QueryClientProvider>,
  );
  return {
    user: userEvent.setup(),
    checkBookItem,
    setBookAnswer,
    fields: () => screen.getAllByRole<HTMLInputElement>("textbox"),
    rows: () => [...document.querySelectorAll<HTMLElement>(".cs-item")],
    /** What a screen reader is told about the items. */
    told: () =>
      [...document.querySelectorAll(".cs-item [role=status]")].map((e) => e.textContent ?? ""),
    reply: (r: BookCheckResult, at = 0) => act(async () => waiting.splice(at, 1)[0]!(r)),
  };
}
const said = (row: HTMLElement) =>
  row.querySelector(".cs-ok, .cs-bad, .cs-hint:not(.ex-built *)")?.textContent;

describe("Enter on a computer", () => {
  it("goes over items and exercises without a field", async () => {
    const { user, fields } = unit([
      exercise(1, "gapfill", [
        gap("De ____ is rood.", "fiets"),
        gap("Geen gat."),
        gap("Ook niet."),
      ]),
      exercise(2, "unknown", [], { raw: "Lees de tekst." }),
      exercise(3, "matching", [], { raw: "a b" }),
      exercise(4, "gapfill", [gap("Het is ____.", "laat")]),
    ]);
    fields()[0]!.focus();
    await user.keyboard("fiets{Enter}laat");
    expect(fields().map((f) => f.value)).toEqual(["fiets", "laat"]);
  });

  it("leaves a checked answer as it is at the end of the page", async () => {
    const { user, fields, checkBookItem } = unit([
      exercise(1, "gapfill", [gap("De ____ is rood.", "fiets")]),
      exercise(2, "unknown", [], { raw: "Lees de tekst." }),
    ]);
    fields()[0]!.focus();
    await user.keyboard("fiets{Enter}laat{Enter}");
    expect(fields()[0]).toHaveValue("fiets");
    expect(checkBookItem).toHaveBeenCalledTimes(1);
    // The next Tab goes on from there.
    await user.tab();
    expect(screen.getByRole("button", { name: "Menu of item 1" })).toHaveFocus();
  });

  it("goes over answers that were checked before", async () => {
    const { user, fields } = unit([
      exercise(
        1,
        "gapfill",
        [gap("Ik ____ ____.", "ga|weg"), gap("Jij ____.", "komt"), gap("Wij ____.", "gaan")],
        { answers: [{ answer: "ga|wegg", correct: false }, { answer: "komt", correct: true }, {}] },
      ),
    ]);
    fields()[0]!.focus();
    await user.keyboard("{Enter}gaan");
    expect(fields().map((f) => f.value)).toEqual(["ga", "wegg", "komt", "gaan"]);
  });

  it("places one word with a held press", async () => {
    unit([
      exercise(1, "sentence-building", [gap("", "Anne woont", { chunks: ["woont", "Anne"] })]),
    ]);
    const tile = screen.getByRole("button", { name: "Anne" });
    // fireEvent says false when the press was stopped, so it becomes no click.
    expect(fireEvent.keyDown(tile, { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(tile, { key: "Enter", repeat: true })).toBe(false);
  });

  it("writes no lines in the notes with the press that went there", async () => {
    const { fields } = unit([
      exercise(1, "gapfill", [gap("De ____ is rood.", "fiets")]),
      exercise(2, "open-task", []),
    ]);
    fields()[0]!.focus();
    fireEvent.change(fields()[0]!, { target: { value: "fiets" } });
    fireEvent.keyDown(fields()[0]!, { key: "Enter" });
    const notes = screen.getByRole("textbox", { name: "Your notes" });
    expect(notes).toHaveFocus();
    expect(fireEvent.keyDown(notes, { key: "Enter", repeat: true })).toBe(false);
    fireEvent.keyUp(notes, { key: "Enter" });
    expect(fireEvent.keyDown(notes, { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(notes, { key: "Enter", repeat: true })).toBe(true);
  });
});

describe.each([true, false])("an item (computer: %s)", (computer) => {
  it("does not call an answer wrong that was never judged", () => {
    const { rows } = unit(
      [
        exercise(
          1,
          "gapfill",
          [gap("Zonder ____."), gap("Met ____.", "mij"), gap("Dit ____.", "is")],
          {
            answers: ["antwoord", "mij", "was"].map((answer) => ({ answer, correct: false })),
          },
        ),
      ],
      { computer },
    );
    expect(said(rows()[0]!)).toContain("No answer to compare with.");
    // Its own answer became the answer to compare with.
    expect(said(rows()[1]!)).toBe("Correct");
    expect(said(rows()[2]!)).toBe("Not quite");
  });

  it("shows the sentence that was built before", async () => {
    const chunks = ["in", "in Utrecht", "Anne", "woont", "Anne"];
    const { rows, user, checkBookItem } = unit(
      [
        exercise(1, "sentence-building", [gap("", "Anne woont in Utrecht", { chunks })], {
          answers: [{ answer: "Anne woont in Utrecht", correct: true }],
        }),
      ],
      { computer },
    );
    expect(rows()[0]!.querySelector(".ex-built")).toHaveTextContent(/^Anne woont in Utrecht$/);
    expect(said(rows()[0]!)).toBe("Correct");
    expect(screen.getByRole("button", { name: "in Utrecht" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "in" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(rows()[0]!.querySelector(".ex-built")).toHaveTextContent(/^Anne woont$/);
    expect(checkBookItem).not.toHaveBeenCalled();
  });

  it("keeps the newest result when an older reply comes later", async () => {
    const { rows, fields, reply } = unit([exercise(1, "gapfill", [gap("Anne ____.", "woont")])], {
      computer,
    });
    for (const value of ["woon", "woont"]) {
      fireEvent.change(fields()[0]!, { target: { value } });
      fireEvent.keyDown(fields()[0]!, { key: "Enter" });
    }
    await reply({ correct: true }, 1);
    await reply({ correct: false, expected: "woont" });
    expect(said(rows()[0]!)).toBe("Correct");
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("leaves the cursor in the blank that is being fixed", async () => {
    const { user } = unit([exercise(1, "gapfill", [gap("Ik ____ op ____.", "sta|maandag")])], {
      computer,
    });
    const fix = async () => {
      await user.click(screen.getByRole("button", { name: "Menu of item 1" }));
      await user.click(await screen.findByRole("menuitem", { name: "Fix answer…" }));
    };
    const blank = (n: number) =>
      screen.getByRole("textbox", { name: `Correct answer, blank ${n}` });
    await fix();
    await waitFor(() => expect(blank(1)).toHaveFocus());
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await fix();
    blank(2).focus();
    await new Promise((done) => setTimeout(done, 90));
    expect(blank(2)).toHaveFocus();
  });

  it("shows the answers of several blanks without the stored line between them", async () => {
    const { rows, user, fields, reply, setBookAnswer } = unit(
      [exercise(1, "gapfill", [gap("Ik ____ op ____ om ____ uur.", "sta|maandag|zeven")])],
      { computer },
    );
    fireEvent.change(fields()[0]!, { target: { value: "ga" } });
    await user.click(screen.getByRole("button", { name: "Check answers" }));
    await reply({ correct: false, expected: "sta|maandag|zeven" });
    expect(said(rows()[0]!)).toBe("Not quite. Expected: sta, maandag, zeven");
    await user.click(screen.getByRole("button", { name: "Menu of item 1" }));
    await user.click(await screen.findByRole("menuitem", { name: "Fix answer…" }));
    const last = screen.getByRole("textbox", { name: "Correct answer, blank 3" });
    expect(last).toHaveValue("zeven");
    await user.clear(last);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await user.type(last, "acht");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(setBookAnswer).toHaveBeenCalledWith("c", 1, 1, 0, "sta|maandag|acht");
  });

  it("an exercise made with AI has no way to change its answer", async () => {
    const { rows, user, fields, reply } = unit(
      [exercise(1, "gapfill", [gap("De ____.", "fiets")])],
      { computer, generated: true },
    );
    await user.type(fields()[0]!, "auto");
    await user.click(screen.getByRole("button", { name: "Check answers" }));
    await reply({ correct: null });
    expect(said(rows()[0]!)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use mine as the answer" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Menu of item/ })).toBeNull();
  });

  it("says that a fixed answer was not saved", async () => {
    const { user } = unit([exercise(1, "gapfill", [gap("De ____.", "fiets")])], {
      computer,
      fails: true,
    });
    await user.click(screen.getByRole("button", { name: "Menu of item 1" }));
    await user.click(await screen.findByRole("menuitem", { name: "Fix answer…" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The answer could not be saved. Press Save to try again.",
    );
    expect(screen.getByRole("textbox", { name: "Correct answer" })).toHaveValue("fiets");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("tells a screen reader the item and its result, once per check", async () => {
    const { told, fields, reply } = unit(
      [
        exercise(1, "gapfill", [gap("De ____.", "fiets"), gap("Een ____.", "boot")], {
          answers: [{ answer: "boot", correct: false }, {}],
        }),
      ],
      { computer },
    );
    // The place is there before its text, and says nothing by itself.
    expect(told()).toEqual(["", ""]);
    const place = document.querySelector(".cs-item [role=status]")!;
    let before: Node | null = null;
    for (let i = 0; i < 2; i++) {
      fireEvent.keyDown(fields()[0]!, { key: "Enter" });
      expect(told()).toEqual(["", ""]);
      await reply({ correct: false, expected: "fiets" });
      expect(told()).toEqual(["Answer 1: Not quite. Expected: fiets", ""]);
      expect(document.querySelector(".cs-item [role=status]")).toBe(place);
      expect(place.firstChild).not.toBe(before);
      before = place.firstChild;
    }
  });
});

it("starts no new practice with a second Enter at the end of one", async () => {
  const moreLikeThis = vi.fn(async () => [{ id: "e1" }]);
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    moreLikeThis,
    answerExercise: async () => ({ correct: true }),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider services={services as never}>
        <ComputerFrameContext.Provider value={true}>
          <BookExercise courseId="c" unitN={1} exercise={EXERCISE} onChanged={() => {}} />
        </ComputerFrameContext.Provider>
      </ServicesProvider>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "More practice like this" }));
  await user.click(await screen.findByRole("button", { name: "End" }));
  const more = screen.getByRole("button", { name: "More practice like this" });
  await waitFor(() => expect(more).toHaveFocus());
  await user.keyboard("{Enter}");
  expect(moreLikeThis).toHaveBeenCalledTimes(1);
  await new Promise((r) => setTimeout(r, RESULT_RESTS + 20));
  // A press that is meant for it starts one; its repeats do nothing.
  expect(fireEvent.keyDown(more, { key: "Enter", repeat: true })).toBe(false);
  await user.keyboard("{Enter}");
  await waitFor(() => expect(moreLikeThis).toHaveBeenCalledTimes(2));
});

describe("a slow check", () => {
  it.each([
    [true, "Checking…"],
    [false, undefined],
  ])("says so on a computer (%s)", async (computer, text) => {
    const { rows, fields, reply } = unit([exercise(1, "gapfill", [gap("De ____.", "fiets")])], {
      computer,
    });
    fireEvent.change(fields()[0]!, { target: { value: "fiets" } });
    fireEvent.keyDown(fields()[0]!, { key: "Enter" });
    // A quick one shows no text that flashes by.
    expect(said(rows()[0]!)).toBeUndefined();
    await act(() => new Promise((r) => setTimeout(r, 450)));
    expect(said(rows()[0]!)).toBe(text);
    await reply({ correct: true });
    expect(said(rows()[0]!)).toBe("Correct");
  });
});
