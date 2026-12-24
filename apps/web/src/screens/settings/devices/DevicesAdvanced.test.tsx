import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../App.js";
import { createMockServices } from "../../../services/mock.js";

vi.mock("../../../platform/demoSite.js", () => ({ DEMO_SITE: true, DOWNLOAD_URL: "" }));

afterEach(cleanup);

const WRONG = "Type an address that starts with https://.";

async function field(nlpUrl: string) {
  const services = createMockServices({ latencyMs: 0 });
  const settings = await services.getSettings();
  services.getSettings = async () => ({ ...settings, nlpUrl });
  render(
    <App
      services={services}
      history={createMemoryHistory({
        initialEntries: ["/settings?section=devices&fold=advanced"],
      })}
    />,
  );
  return screen.findByRole("textbox", { name: "Language server address" });
}

describe("the language server's address in the browser app", () => {
  it("keeps an address without http as typed, and says it isn't one", async () => {
    const input = await field("192.168.1.5:8000");
    expect(await screen.findByText(WRONG)).toBeVisible();
    expect(input).toHaveValue("192.168.1.5:8000");
    // Not while it is being typed.
    await userEvent.click(input);
    expect(screen.queryByText(WRONG)).toBeNull();
    await userEvent.tab();
    expect(screen.getByText(WRONG)).toBeVisible();
  });

  it.each(["", "/nlp", "https://my.server/nlp"])("says nothing about %j", async (url) => {
    await field(url);
    expect(screen.queryByText(WRONG)).toBeNull();
  });
});
