import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { createMockAI } from "../../services/mockAI.js";
import type { AppServices } from "../../services/types.js";

/** Settings → AI settings with `provider` chosen and no key saved. */
async function setup(provider: "custom" | "ollama" | "lmstudio" | "openai" | "anthropic") {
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

  it("has the focus after Save key and Remove, and Remove takes the message of the saved key away", async () => {
    const { user } = await setup("openai");
    await user.type(screen.getByLabelText("API key"), "sk-own");
    await user.click(screen.getByRole("button", { name: "Save key" }));
    expect(await screen.findByText("Key saved on this device.")).toBeVisible();
    expect(screen.getByLabelText("API key")).toHaveFocus();
    await user.click(
      await screen.findByRole("button", { name: "Remove the key from this device" }),
    );
    await waitFor(() => expect(screen.queryByText("Key saved on this device.")).toBeNull());
    expect(screen.getByLabelText("API key")).toHaveFocus();
  });

  it("a key that is refused says so, and a new key takes that away", async () => {
    const { services, user } = await setup("openai");
    vi.mocked(services.testAI).mockRejectedValueOnce(new Error("The key was refused."));
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByRole("alert")).toBeVisible();
    await user.type(screen.getByLabelText("API key"), "sk-own");
    await user.click(screen.getByRole("button", { name: "Save key" }));
    expect(await screen.findByText("Key saved on this device.")).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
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

describe("Settings → AI settings: a passphrase beside a saved key", () => {
  it("can only be typed with a new key, which is saved with it", async () => {
    const { services, user } = await setup("openai");
    await user.type(screen.getByLabelText("API key"), "sk-own");
    await user.click(screen.getByRole("button", { name: "Save key" }));
    await screen.findByText("Key saved on this device.");
    await user.click(screen.getByText("Advanced"));
    const passphrase = screen.getByLabelText("Key passphrase (optional)");
    expect(passphrase).toBeDisabled();
    expect(passphrase).toHaveAttribute("placeholder", "A key is saved on this device");
    expect(
      screen.getByText("To lock the key with a passphrase, type the API key again first."),
    ).toBeVisible();
    await user.type(screen.getByLabelText("API key"), "sk-new");
    await user.type(passphrase, "lange zin");
    await user.click(screen.getByRole("button", { name: "Save key" }));
    await waitFor(() => expect(services.saveAIKey).toHaveBeenLastCalledWith("sk-new", "lange zin"));
  });

  it("goes when the new key is taken out again", async () => {
    const { user } = await setup("openai");
    await user.type(screen.getByLabelText("API key"), "sk-own");
    await user.click(screen.getByRole("button", { name: "Save key" }));
    await screen.findByText("Key saved on this device.");
    await user.click(screen.getByText("Advanced"));
    await user.type(screen.getByLabelText("API key"), "sk-new");
    await user.type(screen.getByLabelText("Key passphrase (optional)"), "lange zin");
    await user.clear(screen.getByLabelText("API key"));
    expect(screen.getByLabelText("Key passphrase (optional)")).toHaveValue("");
  });
});

describe("Settings → AI settings: a locked key", () => {
  const LOCKED = "Your API key is locked.";
  async function locked() {
    const made = await setup("openai");
    const { services, user } = made;
    let open = false;
    services.aiStatus = async () => ({
      configured: open,
      locked: !open,
      keySaved: true,
      encrypted: true,
      needsKey: true,
      label: "OpenAI",
    });
    services.unlockAI = async (p) => {
      if (p !== "geheim") throw new Error("Wrong passphrase.");
      open = true;
    };
    vi.mocked(services.testAI).mockRejectedValueOnce(new Error(LOCKED));
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByText(LOCKED)).toBeVisible();
    return { ...made, field: await screen.findByLabelText("Unlock saved key") };
  }

  it("Enter unlocks it, takes the old message away and leaves the focus on the key", async () => {
    const { user, field } = await locked();
    await user.type(field, "geheim{Enter}");
    await waitFor(() => expect(screen.queryByLabelText("Unlock saved key")).toBeNull());
    expect(screen.queryByText(LOCKED)).toBeNull();
    expect(screen.getByLabelText("API key")).toHaveFocus();
  });

  it("a wrong passphrase leaves the focus in its field, with that message alone", async () => {
    const { user, field } = await locked();
    await user.type(field, "fout");
    await user.click(screen.getByRole("button", { name: "Unlock" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Wrong passphrase.");
    expect(field).toHaveFocus();
  });
});

describe("Settings → AI settings: what a test said", () => {
  it("goes when another provider is chosen", async () => {
    const { services, user } = await setup("openai");
    vi.mocked(services.testAI).mockRejectedValueOnce(new Error("Add your API key first."));
    await user.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByRole("alert")).toBeVisible();
    await user.click(screen.getByRole("combobox", { name: "Provider" }));
    await user.click(await screen.findByRole("option", { name: "Ollama (local)" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("Settings → AI settings: the model list and the month", () => {
  it("is walked with the arrows, Enter picks and Escape closes", async () => {
    const { user } = await setup("openai");
    const box = screen.getByRole("combobox", { name: "Model" });
    await user.clear(box);
    await user.click(box);
    await screen.findByRole("listbox", { name: "Models" });
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowUp}");
    const options = screen.getAllByRole("option");
    expect(box).toHaveAttribute("aria-activedescendant", options[1]!.id);
    const second = options[1]!.querySelector(".model-picker-id")!.textContent;
    await user.keyboard("{Enter}");
    expect(box).toHaveValue(second);
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("says what this month was", async () => {
    await setup("custom");
    expect(await screen.findByText(/This month on this device: 3 requests/)).toHaveTextContent(
      "This month on this device: 3 requests, about 4,200 tokens in and 300 out.",
    );
  });
});

describe("Settings → AI settings: the new look", () => {
  it("says what the key is for, and puts Anthropic's note under the key", async () => {
    await setup("anthropic");
    const hint = screen.getByText(
      "The key stays on this device. Anthropic needs an API key from console.anthropic.com. A claude.ai login does not work here.",
    );
    expect(hint.closest(".k-field")).toContainElement(screen.getByLabelText(/^API key/));
    expect(screen.getAllByText(/console\.anthropic\.com/)).toHaveLength(1);
  });

  it("removes a saved key with its button", async () => {
    const { services, user } = await setup("custom");
    await user.type(screen.getByLabelText("API key"), "sk-own");
    await user.click(screen.getByRole("button", { name: "Save key" }));
    await user.click(
      await screen.findByRole("button", { name: "Remove the key from this device" }),
    );
    await waitFor(async () => expect((await services.aiStatus()).keySaved).toBe(false));
  });

  it("has Use with Claude folded away", async () => {
    await setup("custom");
    const fold = screen.getByText("Use with Claude on your computer").closest("details")!;
    expect(fold).not.toHaveAttribute("open");
    expect(fold).toHaveTextContent("Without an API key");
  });
});
