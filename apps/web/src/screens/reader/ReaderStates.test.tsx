import { QueryClient, QueryClientProvider, type UseQueryResult } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createMockServices } from "../../services/mock.js";
import { ServicesProvider } from "../../services/context.js";
import type { ReadingView } from "../../services/types.js";
import { ReaderStates } from "./ReaderStates.js";
import { SimplifyPage } from "./SimplifyPage.js";

vi.mock("../../shell/UpLink.js", () => ({
  UpLink: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <a href="/library" className={className}>
      {children}
    </a>
  ),
  TextUpLink: (p: { children: (place: string) => React.ReactNode; className?: string }) => (
    <a href="/library" className={p.className}>
      {p.children("Library")}
    </a>
  ),
}));

type Reading = UseQueryResult<ReadingView | null>;
const reading = (r: Partial<Reading>) =>
  ({ data: undefined, isError: false, isPending: false, isFetching: false, ...r }) as Reading;
const states = (r: Partial<Reading>, ...w: (boolean | undefined)[]) =>
  render(
    <ReaderStates
      reading={reading(r)}
      plan={undefined}
      waiting={w.length ? w[0] : false}
      errorDetails={undefined}
    />,
  );
const view = (more: object) =>
  ({ text: { title: "De koe", lang: "nl", content: "De koe." }, plans: [], ...more }) as never;

describe("before the text", () => {
  it("shows bars while it loads, with nothing to say yet (O4)", () => {
    const { container } = states({ isPending: true });
    expect(container.querySelectorAll(".k-skeleton")).toHaveLength(3);
    expect(container).toHaveTextContent("");
  });

  it("says that there is nothing to read, or that the text is gone (O8)", () => {
    const { unmount } = states({ data: view({}) });
    expect(screen.getByText("There is nothing to read here yet")).toBeInTheDocument();
    expect(screen.getByText("The text has no readable words.")).toBeInTheDocument();
    unmount();
    states({ data: null });
    expect(screen.getByText("This text was not found")).toBeInTheDocument();
    expect(screen.getByText("It may have been deleted.")).toBeInTheDocument();
  });

  it.each([
    ["waiting", { isError: true }, true, "Waiting for your computer to prepare this text"],
    ["failed", { isError: true, error: new Error("x") }, false, "This text could not be opened"],
    ["empty", { data: view({}) }, false, "There is nothing to read here yet"],
    ["gone", { data: null }, false, "This text was not found"],
    ["plain", { data: view({ analysisPending: true }) }, false, "De koe"],
  ] as const)("each state has one h1 and one way back: %s", (_name, r, waiting, title) => {
    states(r as Partial<Reading>, waiting);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(title);
    expect(screen.getAllByRole("link", { name: "Back to Library" })).toHaveLength(1);
  });

  it("says nothing failed while it is not known yet whether it waits", () => {
    const { container } = states({ isError: true, error: new Error("x") }, undefined);
    expect(screen.queryByRole("heading")).toBeNull();
    expect(container.querySelector(".k-skeleton")).not.toBeNull();
  });
});

describe("Simplify this part (M6)", () => {
  it("shows the share of known words, both versions and Hide", async () => {
    const onClose = vi.fn();
    const services = {
      ...createMockServices({ latencyMs: 0 }),
      aiSimplify: async () => ({
        before: 0.9,
        after: 0.95,
        unknown: [],
        simplified: "De koe is hier.",
      }),
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ServicesProvider services={services}>
          <SimplifyPage text="De koe staat daar." onClose={onClose} />
        </ServicesProvider>
      </QueryClientProvider>,
    );
    expect(
      await screen.findByText(
        "Words you know: 90.0% in the original, 95.0% in the simplified version.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Original" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Simplified" })).toBeInTheDocument();
    expect(screen.getByText("De koe is hier.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(onClose).toHaveBeenCalled();
  });
});

const simplify = (aiSimplify: () => Promise<never>) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider services={{ ...createMockServices({ latencyMs: 0 }), aiSimplify }}>
        <SimplifyPage text="De koe staat daar." onClose={() => {}} />
      </ServicesProvider>
    </QueryClientProvider>,
  );

describe("a slow text and a retry", () => {
  it("offers the way back once a text takes longer than 5 seconds", () => {
    vi.useFakeTimers();
    states({ isPending: true });
    act(() => vi.advanceTimersByTime(4900));
    expect(screen.queryByRole("link")).toBeNull();
    act(() => vi.advanceTimersByTime(100));
    expect(screen.getByRole("link", { name: "Back to Library" })).toBeInTheDocument();
    vi.useRealTimers();
  });

  it("Try again keeps its place and the focus while it runs, over no 'Simplified part'", async () => {
    let calls = 0;
    simplify(async () => {
      if (calls++ === 0) throw new Error("x");
      return new Promise<never>(() => {});
    });
    const again = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByText("Simplified part")).toBeNull();
    await userEvent.click(again);
    await screen.findByText("Simplifying this part…");
    expect(again).toBeInTheDocument();
    expect(again).toHaveFocus();
    expect(again).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(again);
    expect(calls).toBe(2);
  });

  it("Try word help again keeps its place and the focus while it runs", async () => {
    const refetch = vi.fn();
    const at = (isFetching: boolean) => (
      <ReaderStates
        reading={reading({ data: view({ analysisPending: true }), isFetching, refetch })}
        plan={undefined}
        waiting={false}
        errorDetails={undefined}
      />
    );
    const { rerender } = render(at(false));
    const again = screen.getByRole("button", { name: "Try word help again" });
    await userEvent.click(again);
    rerender(at(true));
    expect(screen.getByText("Preparing word help…")).toBeInTheDocument();
    expect(again).toHaveFocus();
    await userEvent.click(again);
    expect(refetch).toHaveBeenCalledTimes(1);
  });
});
