/** The one-line notes above the lesson card. */
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearDegraded, reportDegraded } from "../../services/degraded.js";
import { demo, renderApp } from "./testKit.js";

afterEach(() => {
  clearDegraded("sync");
  vi.unstubAllGlobals();
  localStorage.clear();
});

const stop = (at = new Date(2026, 11, 23, 10, 42).getTime()) =>
  act(() => reportDegraded("sync", "why it stopped", undefined, at, { stopped: true }));

const line = () => document.querySelector(".sync-stopped-line");

describe("sync stopped", () => {
  it("shows its line on Words and not in the reader", async () => {
    stop();
    renderApp("/words", demo());
    await waitFor(() => expect(line()).toHaveTextContent("why it stopped"));
    cleanup();
    const services = demo();
    const [text] = await services.listTexts();
    renderApp(`/read/${text!.id}`, services);
    await screen.findAllByRole("button");
    expect(line()).toBeNull();
  });
});
