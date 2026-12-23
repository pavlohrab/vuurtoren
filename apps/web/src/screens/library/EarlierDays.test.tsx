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
    const daily = await screen.findByRole("region", { name: "Today's story and news" });
    await userEvent.click(
      await within(daily).findByRole("button", { name: /Koud weer dit weekend/ }),
    );
    expect(await screen.findByText("Could not open it")).toBeInTheDocument();
  });
});
