/** A unit's practice opens words after the answer, as a lesson does. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { ComputerFrameContext } from "@app/ui";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import type { WordInspectorHandle } from "../useWordInspector.js";
import { GeneratedSession } from "./GeneratedSession.js";

let clock = 0;
beforeEach(() => {
  clock = 0;
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  document.body.innerHTML =
    '<div><main id="content"><p id="unit">Unit</p></main><aside class="inspector-panel"></aside></div>';
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SENTENCE = "Zij maakt een lange reis door Europa.";
const exercise = {
  id: "e1",
  kind: "cloze-choice",
  skill: "recall",
  key: "reis",
  instruction: "Choose the missing word",
  prompt: { text: "Zij maakt een lange ____ door Europa.", sentence: SENTENCE, hint: "journey" },
  choices: ["reis", "rust"],
  answer: "reis",
} as Exercise;

const press = (el: Element) => {
  clock += 1000;
  fireEvent.pointerDown(el);
  fireEvent.click(el, { detail: 1 });
};

async function answered(computer: boolean, current: string | null = null) {
  const inspector: WordInspectorHandle = {
    open: vi.fn(),
    openKey: vi.fn(),
    close: vi.fn(),
    current,
    portal: null,
  };
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    answerExercise: async () => ({ correct: true }),
  };
  const onDone = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider services={services as never}>
        <ComputerFrameContext value={computer}>
          <GeneratedSession
            label="Exercise 1"
            exercises={[exercise]}
            onDone={onDone}
            inspector={inspector}
          />
        </ComputerFrameContext>
      </ServicesProvider>
    </QueryClientProvider>,
  );
  expect(document.querySelector("[data-word]"), "before the answer no word opens").toBeNull();
  await act(async () => press(screen.getByRole("button", { name: /reis/ })));
  return { inspector, onDone };
}

describe.each([
  ["phone", false],
  ["computer", true],
])("a unit's practice on a %s", (_size, computer) => {
  it("opens a word of the answered sentence on the word card", async () => {
    const { inspector } = await answered(computer);
    const word = screen.getByRole("button", { name: "lange" });
    press(word);
    expect(inspector.open).toHaveBeenLastCalledWith("lange", SENTENCE, word, {
      key: "reis",
      meaning: "journey",
      form: undefined,
    });
  });

  it("leaves the word card's column live, and nothing else of the page", async () => {
    await answered(computer);
    expect(document.querySelector(".inspector-panel")!.closest("[inert]")).toBeNull();
    expect(document.getElementById("unit")!.closest("[inert]")).not.toBeNull();
    expect(screen.getByRole("button", { name: "lange" }).closest("[inert]")).toBeNull();
  });

  it("closes the card at Esc and stays", async () => {
    const { inspector, onDone } = await answered(computer, "lange");
    vi.mocked(inspector.close).mockClear();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(inspector.close).toHaveBeenCalledOnce();
    expect(onDone).not.toHaveBeenCalled();
  });
});
