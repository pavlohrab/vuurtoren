import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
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
