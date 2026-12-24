import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { describe, expect, it, vi } from "vitest";
import { ServicesProvider } from "../services/context.js";
import { createMockAI } from "../services/mockAI.js";
import { createMockServices } from "../services/mock.js";
import { type SentenceGrammar, SentencePanel } from "./ReaderAI.js";

function renderExplain(configured: boolean) {
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    ...createMockAI(() => Promise.resolve(), { configured }),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider services={services}>
        <SentencePanel sentence="Ik bel je op." />
      </ServicesProvider>
    </QueryClientProvider>,
  );
  return services;
}

describe("the Sentence tab", () => {
  it("explains the sentence, formatted, and answers follow-up questions", async () => {
    renderExplain(true);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Explain this sentence" }));
    expect(await screen.findByText(/mock explanation/)).toBeInTheDocument();
    await user.type(screen.getByRole("textbox", { name: "Ask about this sentence" }), "Why?");
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect(await screen.findByText(/Answer 1/)).toBeInTheDocument();
    // Formatted: the answer's **keek** is bold, not stars.
    expect(screen.getByText("keek").tagName).toBe("STRONG");
    expect(screen.getByRole("textbox", { name: "Ask about this sentence" })).toHaveValue("");
  });
  it("offers no explanation when no provider is configured", async () => {
    const services = renderExplain(false);
    await services.aiStatus();
    await act(() => Promise.resolve());
    expect(screen.queryByText(/Add your AI key/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Explain this sentence" })).toBeNull();
  });
});

const SEPARABLE = { id: "separable-verbs", title: "Separable verbs", note: "bel … op" };
const PRONOUNS = {
  id: "personal-pronouns",
  title: "Personal pronouns",
  note: "Ik is the subject.",
  frequent: true,
};

async function showGrammar(grammar: SentenceGrammar[]) {
  const onFocusTopic = vi.fn();
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    ...createMockAI(() => Promise.resolve(), { configured: false }),
  };
  const Panel = () => (
    <SentencePanel sentence="Ik bel je op." grammar={grammar} onFocusTopic={onFocusTopic} />
  );
  const router = createRouter({
    routeTree: createRootRoute({ component: Panel }),
    history: createMemoryHistory(),
  });
  const view = render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider services={services}>
        <RouterProvider router={router} />
      </ServicesProvider>
    </QueryClientProvider>,
  );
  await screen.findByRole("heading", { name: "Grammar in this sentence" });
  return { ...view, onFocusTopic };
}

describe("grammar in the Sentence tab", () => {
  it("each topic can be focused and opened, also on a phone with no margin marks", async () => {
    const { onFocusTopic } = await showGrammar([SEPARABLE]);
    // The topic's name is its link, and comes before Show in the text.
    const link = screen.getByRole("link", { name: "Open the topic: Separable verbs" });
    expect(link).toHaveTextContent(/^Separable verbs$/);
    expect(link).toHaveAttribute("href", "/grammar/separable-verbs");
    const show = screen.getByRole("button", { name: "Show in the text: Separable verbs" });
    expect(link.compareDocumentPosition(show)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await userEvent.setup().click(show);
    expect(onFocusTopic).toHaveBeenCalledWith("separable-verbs");
  });

  it("frequent topics are last under their label", async () => {
    const { container } = await showGrammar([PRONOUNS, SEPARABLE]);
    expect(container.querySelector(".sentence-panel")!.textContent).toMatch(
      /bel … op.*Common in every text.*Ik is the subject/,
    );
    expect(screen.getAllByText("Ik is the subject.")).toHaveLength(1);
  });

  it("no label without frequent topics", async () => {
    await showGrammar([SEPARABLE]);
    expect(screen.queryByText("Common in every text")).toBeNull();
  });
});
