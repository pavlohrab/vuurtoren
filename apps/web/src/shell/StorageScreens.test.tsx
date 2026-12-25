import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadBytes } from "../screens/settings/DataSettings.js";
import { LockedScreen } from "../desktop/LockedScreen.js";
import {
  BlockedScreen,
  BusyTabScreen,
  ClosingScreen,
  ElsewhereScreen,
  StartFailedScreen,
} from "./StorageScreens.js";

vi.mock("../screens/settings/DataSettings.js", () => ({ downloadBytes: vi.fn() }));

afterEach(() => vi.clearAllMocks());

const button = (name: string) => screen.getByRole("button", { name });

describe("the screens about storage", () => {
  it("data from a newer Vuurtoren: Download backup saves the file, Reload is there", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    render(<BlockedScreen message="Made by 9.0." download={() => Promise.resolve(bytes)} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Made by 9.0.");
    expect(button("Reload")).toBeEnabled();
    await userEvent.click(button("Download backup"));
    expect(downloadBytes).toHaveBeenCalledWith(bytes, expect.stringMatching(/sqlite/));
  });

  it("a backup that fails says so without the raw message", async () => {
    const fail = () => Promise.reject(new TypeError("TypeError: x is undefined"));
    render(<BlockedScreen message="Made by 9.0." download={fail} />);
    await userEvent.click(button("Download backup"));
    expect(
      await screen.findByText("The backup could not be created. Try again."),
    ).toBeInTheDocument();
  });

  it("each has its button", async () => {
    const takeOver = vi.fn(() => new Promise<void>(() => {}));
    const busy = render(<BusyTabScreen onUseHere={takeOver} />);
    await userEvent.click(button("Use Vuurtoren in this tab"));
    expect(takeOver).toHaveBeenCalledOnce();
    expect(button("Use Vuurtoren in this tab")).toHaveAttribute("aria-disabled", "true");
    busy.unmount();
    const elsewhere = render(<ElsewhereScreen />);
    expect(button("Use Vuurtoren in this tab")).toBeEnabled();
    elsewhere.unmount();
    const closing = render(<ClosingScreen stuck={false} />);
    expect(screen.getByRole("status")).toHaveTextContent("still closing");
    expect(screen.queryByRole("button")).toBeNull();
    closing.unmount();
    const stuck = render(<ClosingScreen stuck />);
    expect(button("Try again")).toBeEnabled();
    stuck.unmount();
    render(<StartFailedScreen reason="No." />);
    expect(button("Try again")).toBeEnabled();
  });

  it("a locked data file: Try again, or Open anyway", async () => {
    const open = vi.fn(() => new Promise<void>(() => {}));
    render(
      <LockedScreen
        path="/home/a/vuurtoren.sqlite"
        lock={{ host: "laptop", pid: 9, since: 1, seen: 2 }}
        onOpenAnyway={open}
      />,
    );
    expect(button("Try again")).toBeEnabled();
    expect(screen.getByText("/home/a/vuurtoren.sqlite")).toBeInTheDocument();
    await userEvent.click(button("Open anyway"));
    expect(open).toHaveBeenCalledOnce();
    expect(button("Try again")).toBeDisabled();
  });
});
