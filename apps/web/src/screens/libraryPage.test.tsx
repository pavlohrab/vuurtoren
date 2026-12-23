/** Library's page: its head, the away line, the empty Library, loading and the error. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { currentDevice } from "../platform/index.js";
import { reportDegraded, resetDegraded } from "../services/degraded.js";
import { createMockServices } from "../services/mock.js";
import type { AppServices } from "../services/types.js";

vi.mock("../platform/index.js", async (load) => {
  const real = await load<typeof import("../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

beforeEach(() => resetDegraded());
afterEach(() => {
  resetDegraded();
  vi.mocked(currentDevice).mockReset();
  localStorage.clear();
});

function phone() {
  const real = currentDevice();
  vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
}

type Place = { kind: string; label: string; computer?: boolean } | null;
const SERVER: Place = { kind: "server", label: "vuurtoren.example" };

function show(patch: Partial<AppServices> = {}, place?: Place) {
  const base = createMockServices({ latencyMs: 0 });
  const services: AppServices = { ...base, ...patch };
  if (place !== undefined) {
    services.syncStatus = async () => ({ ...(await base.syncStatus()), place }) as never;
  }
  render(<App services={services} history={createMemoryHistory({ initialEntries: ["/library"] })} />);
  return { services, user: userEvent.setup() };
}

const serverGone = () => act(() => reportDegraded("nlp", "The server cannot be reached."));
const addText = () => screen.queryByRole("link", { name: "Add text" });

describe("Library's page", () => {
  it("keeps Add text while the phone's server is away (B3)", async () => {
    phone();
    show({}, SERVER);
    expect(await screen.findByRole("link", { name: "Add text" })).toBeVisible();
    serverGone();
    expect(addText()).not.toBeNull();
  });

  it("says when the texts could not be loaded, with Try again (B55)", async () => {
    const listTexts = vi.fn(async () => {
      throw new Error("no database");
    });
    const { user } = show({ listTexts });
    await screen.findByText("Your texts could not be loaded.", {}, { timeout: 5000 });
    const before = listTexts.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(listTexts.mock.calls.length).toBeGreaterThan(before));
  });

  it("asks again for a text that is being planned (B56)", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const first = (await base.listTexts())[0]!;
    const listTexts = vi.fn(async () => [{ ...first, planning: listTexts.mock.calls.length < 2 }]);
    show({ listTexts });
    await waitFor(() => expect(listTexts.mock.calls.length).toBeGreaterThan(1), { timeout: 4000 });
  });
});
