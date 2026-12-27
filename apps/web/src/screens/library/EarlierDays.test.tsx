import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { layout } from "../../shell/testLayout.js";

afterEach(() => vi.unstubAllGlobals());

describe("A daily text", () => {
  it("says Could not open it when it fails", async () => {
    const services = createMockServices({ latencyMs: 0 });
    services.openNews = async () => {
      throw new Error("gone");
    };
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/library"] })} />,
    );
    const daily = await screen.findByRole("region", { name: "Earlier days" });
    await userEvent.click(within(daily).getByText("Stories and news from earlier days"));
    await userEvent.click(
      await within(daily).findByRole("button", { name: /Meer mensen met de trein/ }),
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
    const daily = await screen.findByRole("region", { name: "Earlier days" });
    const fold = (await within(daily).findByText("Stories and news from earlier days")).closest(
      "details",
    )!;
    expect(fold).not.toHaveAttribute("open");
    expect(fold.textContent).not.toContain("·");
    const soup = within(fold).getByRole("button", { name: /Een pan vol soep/ });
    expect(soup.querySelector("b")!.textContent).toBe("B1");
    expect(soup).toHaveTextContent(/B1, \d+ words, \d+ new/);
    const train = within(fold).getByRole("button", { name: /Meer mensen met de trein/ });
    expect(train).toHaveTextContent(/Radio Duinwijk.*\d+ words, \d+ new/);
  });

  it("the row that is opened says so, and the others take no press", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const openNews = vi.fn(() => new Promise<string>(() => undefined));
    services.openNews = openNews;
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/library"] })} />,
    );
    const daily = await screen.findByRole("region", { name: "Earlier days" });
    await userEvent.click(within(daily).getByText("Stories and news from earlier days"));
    const train = await within(daily).findByRole("button", { name: /Meer mensen met de trein/ });
    const soup = within(daily).getByRole("button", { name: /Een pan vol soep/ });
    await userEvent.click(train);
    expect(train).toHaveAttribute("aria-busy", "true");
    expect(soup).not.toHaveAttribute("aria-busy");
    expect(soup).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(soup);
    expect(openNews).toHaveBeenCalledTimes(1);
  });

  it("a phone keeps its rows", async () => {
    layout("phone");
    render(
      <App
        services={createMockServices({ latencyMs: 0 })}
        history={createMemoryHistory({ initialEntries: ["/library"] })}
      />,
    );
    const daily = await screen.findByRole("region", { name: "Earlier days" });
    expect(daily.querySelector(".daily-news-item")).not.toBeNull();
    expect(daily.querySelector(".k-row")).toBeNull();
  });
});
