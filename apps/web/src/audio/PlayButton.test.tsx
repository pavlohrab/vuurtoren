import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@app/ui";
import { ServicesProvider } from "../services/context.js";
import { createMockServices } from "../services/mock.js";
import { readFileSync } from "node:fs";
import { PlayButton } from "./useSay.js";

vi.mock("../practice/speech.js", () => ({ dutchVoiceAvailable: async () => false }));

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
