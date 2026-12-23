import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createMockServices } from "../../services/mock.js";
import { ServicesProvider } from "../../services/context.js";
import type { TextListItem } from "../../services/types.js";
import { LibraryTextCover } from "./LibraryTextCover.js";

async function show(finished: boolean) {
  const services = createMockServices({ latencyMs: 0 });
  const text = (await services.listTexts()).find((t) => t.id === "t-weer") as TextListItem;
  services.finishedTexts = async () =>
    finished ? [{ textId: text.id, level: null, words: text.wordCount, at: 1 }] : [];
  const client = new QueryClient();
  const { container } = render(
    <QueryClientProvider client={client}>
      <ServicesProvider services={services}>
        <LibraryTextCover text={text} look="mounted" progress={1} />
      </ServicesProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(client.isFetching()).toBe(0));
  return container.querySelector<HTMLElement>(".k-cover")!;
}

describe("LibraryTextCover, today's look", () => {
  it("does not ask for the finished texts", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const text = (await services.listTexts()).find((t) => t.id === "t-weer") as TextListItem;
    const asked = vi.fn(async () => []);
    services.finishedTexts = asked;
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <ServicesProvider services={services}>
          <LibraryTextCover text={text} />
        </ServicesProvider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(asked).not.toHaveBeenCalled();
  });
});

describe("LibraryTextCover, mounted", () => {
  it("a text whose text was seen has the band", async () => {
    const cover = await show(true);
    await waitFor(() => expect(cover).toHaveAttribute("data-finished"));
  });

  it("a jump to the end finishes nothing", async () => {
    const cover = await show(false);
    expect(cover).not.toHaveAttribute("data-finished");
    expect(cover.querySelector(".k-cover-line")).not.toBeNull();
  });
});
