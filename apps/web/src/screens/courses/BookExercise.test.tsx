import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ComputerFrameContext } from "@app/ui";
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
