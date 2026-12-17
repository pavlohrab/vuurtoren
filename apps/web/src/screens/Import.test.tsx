import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { currentDevice } from "../platform/index.js";
import { COMPUTER_AWAY } from "../services/errors.js";
import { createMockServices } from "../services/mock.js";
import type { AppServices } from "../services/types.js";

/** A touch screen: matchMedia says the pointer is coarse. */
function touchScreen() {
  const real = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q: string) => ({ ...real(q), matches: q.includes("pointer: coarse") }) as MediaQueryList,
  );
}

function setup(path: string, patch: Partial<AppServices> = {}) {
  const services = { ...createMockServices({ latencyMs: 0 }), ...patch };
  render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
  return userEvent.setup();
}

vi.mock("../platform/index.js", async (load) => {
  const real = await load<typeof import("../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(currentDevice).mockReset();
});

describe("Add text from a link", () => {
  it("fills the web address from ?url", async () => {
    const url = "https://example.com/nieuws/koud-weekend";
    setup(`/import?tab=web&url=${encodeURIComponent(url)}`);
    expect(await screen.findByLabelText("Web address")).toHaveValue(url);
  });
});

describe("Add text on a phone", () => {
  it("offers Choose photo and Take photo (the camera), then a preview with Replace and Remove", async () => {
    touchScreen();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const user = setup("/import?tab=photo");
    expect(await screen.findByRole("button", { name: /Choose photo/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Take photo/ })).toBeVisible();
    expect(screen.queryByText(/drop it here/)).toBeNull();
    const camera = screen.getByLabelText("Take photo");
    expect(camera).toHaveAttribute("capture", "environment");
    expect(camera).toHaveAttribute("accept", "image/*");
    await user.upload(camera, new File(["x"], "page.jpg", { type: "image/jpeg" }));
    expect(screen.getByRole("img", { name: /page\.jpg/ })).toHaveAttribute("src", "blob:photo");
    expect(screen.getByRole("button", { name: "Replace" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.queryByRole("img", { name: /page\.jpg/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Choose photo/ })).toBeVisible();
  });

  it("says Choose PDF, and keeps the chosen file in view when the import fails", async () => {
    touchScreen();
    const importText = vi.fn(async () => {
      throw new Error("The server could not read the PDF.");
    });
    const user = setup("/import?tab=pdf", { importText });
    await user.upload(
      await screen.findByLabelText("Choose PDF"),
      new File(["%PDF"], "les-3.pdf", { type: "application/pdf" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    expect(await screen.findByText(/could not read the PDF/)).toBeVisible();
    expect(screen.getByText("les-3.pdf")).toBeVisible();
    expect(screen.getByRole("button", { name: "Replace" })).toBeVisible();
  });
});

describe("Add text on a phone paired with its computer", () => {
  function pairedPhone(reachable: boolean) {
    const real = currentDevice();
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    setup("/import", {
      syncStatus: async () =>
        ({ place: { kind: "server", label: "Your computer", computer: true } }) as never,
      computerState: async () =>
        reachable ? { ready: true } : { ready: false, message: COMPUTER_AWAY },
    });
  }

  it("a phone paired with its computer: the line says what is needed when the computer does not answer", async () => {
    pairedPhone(false);
    expect(await screen.findByText(COMPUTER_AWAY)).toBeVisible();
    expect(screen.getByRole("button", { name: "Add text" })).toBeVisible();
  });

  it("a phone paired with its computer: no line when the computer answers", async () => {
    pairedPhone(true);
    expect(await screen.findByRole("button", { name: "Add text" })).toBeVisible();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText(COMPUTER_AWAY)).toBeNull();
  });
});
