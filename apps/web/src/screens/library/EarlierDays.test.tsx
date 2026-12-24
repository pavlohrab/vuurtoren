import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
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
});
