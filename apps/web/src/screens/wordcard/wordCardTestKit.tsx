/** The word card opened as Talk, Practice and a unit open it, for its tests. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NativeModeContext, ToastProvider, TooltipProvider, WordText } from "@app/ui";
import { type ReactNode, useMemo, useState } from "react";
import { expect, vi } from "vitest";
import { ServicesProvider } from "../../services/context.js";
import type { AppServices } from "../../services/types.js";
import { PHONE } from "../../shell/isComputer.js";
import { ShellContext, type ShellState } from "../../shell/ShellContext.js";
import { useWordInspector } from "../useWordInspector.js";

/** A tap that comes later than a double tap's second one. */
export const later = () => act(() => new Promise((r) => setTimeout(r, 320)));

export function Around({ services, children }: { services: AppServices; children: ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } }),
  );
  const [inspectorEl, setEl] = useState<HTMLElement | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const shell = useMemo<ShellState>(
    () => ({
      setHeader: () => {},
      holdMenusOff: () => () => {},
      holdTopBarOff: () => () => {},
      showMenus: () => () => {},
      mode: "read",
      setMode: () => {},
      sidebarCollapsed: false,
      toggleSidebar: () => {},
      inspectorEl,
      setInspectorAvailable: () => {},
      inspectorOpen,
      setInspectorOpen,
      contentsWidth: 0,
      cardWidth: 0,
      readerRoom: 0,
      setContentsColumn: () => {},
      bothFit: true,
    }),
    [inspectorEl, inspectorOpen],
  );
  return (
    <ServicesProvider services={services}>
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ToastProvider>
            <NativeModeContext value={true}>
              <ShellContext value={shell}>
                <main id="content">{children}</main>
                <aside ref={setEl} aria-label="Inspector" inert={!inspectorOpen} />
              </ShellContext>
            </NativeModeContext>
          </ToastProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </ServicesProvider>
  );
}

function Page() {
  const inspector = useWordInspector("converse");
  return (
    <>
      <p>Plain text</p>
      <WordText
        text="gracht fiets"
        selected={inspector.current}
        onWord={(form, el) => inspector.open(form, "De gracht is hier.", el)}
      />
      <button type="button" onClick={(e) => inspector.openKey("stad", e.currentTarget)}>
        stad
      </button>
      <button type="button" onClick={(e) => inspector.openKey("gracht", e.currentTarget)}>
        other gracht
      </button>
      <button type="button">Continue</button>
      {inspector.portal}
    </>
  );
}

export function open(services: AppServices, { phone = false } = {}) {
  if (phone)
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === PHONE,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  const user = userEvent.setup();
  render(
    <Around services={services}>
      <Page />
    </Around>,
  );
  return user;
}
export const word = (name: string) =>
  within(screen.getByRole("main")).getByRole("button", { name });
export const region = (name: string) => screen.findByRole("region", { name });
export const foot = () => document.querySelector<HTMLElement>(".k-card-foot")!;
export const says = (line: string | RegExp) =>
  waitFor(() => expect(within(foot()).getByRole("status")).toHaveTextContent(line));
export const button = (name: string | RegExp) => within(foot()).findByRole("button", { name });
