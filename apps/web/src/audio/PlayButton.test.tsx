import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@app/ui";
import { ServicesProvider } from "../services/context.js";
import { createMockServices } from "../services/mock.js";
import { readFileSync } from "node:fs";
import { PlayButton } from "./useSay.js";
import { useReaderAudio } from "./ReaderAudio.js";
import type { InspectorEntry } from "@app/core";

vi.mock("../practice/speech.js", () => ({ dutchVoiceAvailable: async () => false }));
vi.mock("./play.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./play.js")>()),
  say: async () => true,
}));

describe("PlayButton with nothing to play", () => {
  it("is labeled No recording and carries the muted state", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ServicesProvider services={createMockServices({ latencyMs: 0 })}>
          <ToastProvider>
            <PlayButton
              label="Play the sentence"
              playing={false}
              onPlay={() => {}}
              check={{ key: "none", what: () => null }}
            />
          </ToastProvider>
        </ServicesProvider>
      </QueryClientProvider>,
    );
    const btn = await screen.findByRole("button", { name: "No recording" });
    expect(btn).toHaveClass("play-btn--none");
  });

  it("colors the muted state with the muted ink token, not the danger red", () => {
    const css = readFileSync("src/audio/audio.css", "utf8");
    const rule = /\.play-btn\.play-btn--none\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(rule).toContain("color: var(--ink-muted)");
    expect(rule).not.toContain("--danger");
  });
});

describe("PlayButton's name", () => {
  const show = (button: ReactNode) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ServicesProvider services={createMockServices({ latencyMs: 0 })}>
          <ToastProvider>{button}</ToastProvider>
        </ServicesProvider>
      </QueryClientProvider>,
    );

  it("a play button names the Dutch it plays", () => {
    show(<PlayButton word="de buurman" playing={false} onPlay={() => {}} />);
    const btn = screen.getByRole("button", { name: "Play de buurman" });
    const parts = btn.getAttribute("aria-labelledby")!.split(" ");
    const dutch = parts.map((id) => document.getElementById(id)!).find((el) => el.lang === "nl");
    expect(dutch).toHaveAttribute("aria-label", "de buurman");
    expect(btn).toHaveAttribute("title", "Play de buurman");
  });

  it("a label beside the word stays the hint, not the name", () => {
    show(<PlayButton word="de brug" label="Play the word (R)" playing={false} onPlay={() => {}} />);
    const btn = screen.getByRole("button", { name: "Play de brug" });
    expect(btn).toHaveAttribute("title", "Play the word (R)");
  });
});

describe("the reader's word button", () => {
  function WordButton({ entry }: { entry: InspectorEntry }) {
    return useReaderAudio().wordButton(entry);
  }

  it.each([
    ["buurmannen", { lemma: "buurman", article: "de" }, "Play de buurman"],
    ["loopt", { lemma: "lopen" }, "Play lopen"],
  ])(
    "is named by what the recording says, not by the form in the text: %s",
    async (surface, word, name) => {
      const entry = { tokenIndex: 0, surface, ...word } as InspectorEntry;
      const services = {
        ...createMockServices({ latencyMs: 0 }),
        audioClip: async () => new Blob(["x"], { type: "audio/mpeg" }),
      };
      render(
        <QueryClientProvider client={new QueryClient()}>
          <ServicesProvider services={services}>
            <ToastProvider>
              <WordButton entry={entry} />
            </ToastProvider>
          </ServicesProvider>
        </QueryClientProvider>,
      );
      expect(await screen.findByRole("button", { name })).toBeInTheDocument();
    },
  );
});
