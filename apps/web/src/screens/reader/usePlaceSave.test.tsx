// @vitest-environment jsdom
/** The reader's place is saved when the page is hidden or left, not only after its pause. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import { usePlaceSave } from "./usePlaceSave.js";

afterEach(() => void vi.restoreAllMocks());

it.each([
  ["left", () => window.dispatchEvent(new Event("pagehide"))],
  [
    "hidden",
    () => {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    },
  ],
])("a place that waits is saved at once, and once, when the page is %s", (_, go) => {
  const services = createMockServices({ latencyMs: 0 });
  const savePlace = vi.fn(async () => undefined);
  services.savePlace = savePlace;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider services={services}>{children}</ServicesProvider>
    </QueryClientProvider>
  );
  const { result, unmount } = renderHook(() => usePlaceSave("t1", [], 2), { wrapper });
  result.current.savePlaceSoon(40);
  expect(savePlace).not.toHaveBeenCalled();
  go();
  expect(savePlace.mock.calls).toEqual([["t1", 2, 40]]);
  go();
  unmount();
  expect(savePlace).toHaveBeenCalledTimes(1);
});
