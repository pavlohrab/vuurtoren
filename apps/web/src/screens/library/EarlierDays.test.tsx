import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";

describe("A daily text", () => {
  it("says Could not open it when it fails", async () => {
    const services = createMockServices({ latencyMs: 0 });
    services.openNews = async () => {
      throw new Error("gone");
    };
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/library"] })} />,
    );
    const daily = await screen.findByRole("region", { name: "Today's story and news" });
    await userEvent.click(
      await within(daily).findByRole("button", { name: /Koud weer dit weekend/ }),
    );
    expect(await screen.findByText("Could not open it")).toBeInTheDocument();
  });
});

describe("Stories and news from earlier days", () => {
  it("no dot in an earlier day's row", async () => {
    const services = createMockServices({ latencyMs: 0 });
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/library"] })} />,
    );
    const daily = await screen.findByRole("region", { name: "Today's story and news" });
    const fold = (await within(daily).findByText("Stories and news from earlier days")).closest(
      "details",
    )!;
    expect(fold).not.toHaveAttribute("open");
    expect(fold.textContent).not.toContain("·");
    const soup = within(fold).getByRole("button", { name: /Een pan vol soep/ });
    expect(soup.querySelector("b")!.textContent).toBe("B1");
    expect(soup).toHaveTextContent(/B1, \d+ words, \d+ new/);
    const train = within(fold).getByRole("button", { name: /Meer mensen met de trein/ });
    expect(train).toHaveTextContent(/RTL Nieuws.*\d+ words, \d+ new/);
  });
});

describe("The story of the day, a chosen cover", () => {
  it("shows on its card too", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:own" }));
    const services = createMockServices({ latencyMs: 0 });
    const day = (await services.newsShelf())[0]!;
    for (const s of day.stories)
      await services.setTextCover(
        await services.openNews(s.date, s.slug),
        new Blob(["x"], { type: "image/png" }),
      );
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/library"] })} />,
    );
    const daily = await screen.findByRole("region", { name: "Today's story and news" });
    await waitFor(() =>
      expect(daily.querySelector(".daily-cover img")).toHaveAttribute("src", "blob:own"),
    );
    expect(daily.querySelector(".daily-cover .lib-cover-artwork")).toBeNull();
    vi.unstubAllGlobals();
  });
});
