import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { createMockAI } from "../../services/mockAI.js";
import type { AppServices } from "../../services/types.js";

/** Settings → AI settings with `provider` chosen and no key saved. */
async function setup(provider: "custom" | "ollama" | "lmstudio") {
  const ai = createMockAI(() => Promise.resolve(), { configured: false });
  const base: AppServices = { ...createMockServices({ latencyMs: 0 }), ...ai };
  await base.saveAISettings({ provider, baseUrl: "http://nas:8000/v1", model: "m" });
  const services: AppServices = {
    ...base,
    saveAIKey: vi.fn(base.saveAIKey),
    testAI: vi.fn(base.testAI),
  };
  render(
    <App
      services={services}
      history={createMemoryHistory({ initialEntries: ["/settings?section=ai"] })}
    />,
  );
  await screen.findByRole("button", { name: "Test connection" });
  return { services, user: userEvent.setup() };
}

describe("Settings → AI settings: the API key field", () => {
  it.each(["ollama", "lmstudio"] as const)("%s has none", async (provider) => {
    await setup(provider);
    expect(screen.queryByLabelText("API key")).not.toBeInTheDocument();
  });

  it("is there for Other, and a server without a key is tested without one", async () => {
    const { services, user } = await setup("custom");
    expect(screen.getByLabelText("API key")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    await waitFor(() => expect(services.testAI).toHaveBeenCalled());
    expect(services.saveAIKey).not.toHaveBeenCalled();
  });

  it("saves a key typed for Other", async () => {
    const { services, user } = await setup("custom");
    await user.type(screen.getByLabelText("API key"), "sk-own");
    await user.click(screen.getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(services.saveAIKey).toHaveBeenCalledWith("sk-own", undefined));
  });

  it("can lock the first key saved for Other with a passphrase", async () => {
    const { services, user } = await setup("custom");
    await user.click(screen.getByText("Advanced"));
    await user.type(screen.getByLabelText("Key passphrase (optional)"), "lange zin");
    await user.type(screen.getByLabelText("API key"), "sk-own");
    await user.click(screen.getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(services.saveAIKey).toHaveBeenCalledWith("sk-own", "lange zin"));
  });
});
