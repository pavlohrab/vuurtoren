import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { InspectorEntry } from "@app/core";
import { describe, expect, it, vi } from "vitest";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import { SentenceTab } from "./SentenceTab.js";

const ENTRY = {
  sentence: "Ik woon in Utrecht.",
  sentenceHighlight: [3, 7],
  sentenceTranslation: "I live in Utrecht.",
} as unknown as InspectorEntry;

function show(entry: InspectorEntry, configured: boolean, sentence?: string) {
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    aiStatus: vi.fn(async () => ({ configured }) as never),
    aiExplainSentence: vi.fn(async () => "x"),
  };
  const view = render(
    <ServicesProvider services={services}>
      <QueryClientProvider client={new QueryClient()}>
        <SentenceTab
          entry={entry}
          sentence={sentence}
          from={{ title: "Een dag in Utrecht", textId: "t" }}
        />
      </QueryClientProvider>
    </ServicesProvider>,
  );
  return { ...view, services };
}

describe("the Sentence tab", () => {
  it("has the sentence with the word marked, its English, the title and Explain", async () => {
    const { container, services } = show(ENTRY, true);
    expect(await screen.findByRole("button", { name: "Explain this sentence" })).toBeVisible();
    expect(container.querySelector('p[lang="nl"]')).toHaveTextContent("Ik woon in Utrecht.");
    expect(container.querySelector("mark")).toHaveTextContent("woon");
    expect(screen.getByText("I live in Utrecht.")).toBeVisible();
    expect(screen.getByText("Een dag in Utrecht")).toBeVisible();
    expect(services.aiExplainSentence).not.toHaveBeenCalled();
  });

  it("without an AI there is no Explain, and without a sentence it says so", () => {
    const { unmount } = show(ENTRY, false);
    expect(screen.queryByRole("button")).toBeNull();
    unmount();
    show({ sentence: "", sentenceHighlight: [0, 0] } as unknown as InspectorEntry, true);
    expect(screen.getByText("No sentence for this word.")).toBeVisible();
  });

  it("another sentence than the entry's has no mark and not its English", () => {
    const { container } = show(ENTRY, false, "Wij wonen hier al lang.");
    expect(screen.getByText("Wij wonen hier al lang.")).toBeVisible();
    expect(container.querySelector("mark")).toBeNull();
    expect(screen.queryByText("I live in Utrecht.")).toBeNull();
  });

  it("the title takes its direction from its own letters", () => {
    show(ENTRY, false);
    expect(screen.getByText("Een dag in Utrecht")).toHaveAttribute("dir", "auto");
  });
});
