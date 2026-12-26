// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { createElement, useState, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { ShellContext, useShell, type ShellState } from "../../shell/ShellContext.js";
import { useReaderColumns } from "./useReaderColumns.js";

/** The shell's part: the card open or closed, and whether both columns have room. */
function setup() {
  const room = { bothFit: true };
  const Wrapper = ({ children }: { children: ReactNode }) => {
    const [inspectorOpen, setInspectorOpen] = useState(false);
    const shell = {
      inspectorOpen,
      setInspectorOpen,
      bothFit: room.bothFit,
      contentsWidth: 280,
      cardWidth: inspectorOpen ? 340 : 0,
      readerRoom: 1208,
      setContentsColumn: () => {},
    } as unknown as ShellState;
    return createElement(ShellContext.Provider, { value: shell }, children);
  };
  const hook = renderHook(
    () => ({ columns: useReaderColumns(true, 19.5), card: useShell().inspectorOpen }),
    { wrapper: Wrapper },
  );
  const narrow = () => {
    room.bothFit = false;
    hook.rerender();
  };
  const open = () => [hook.result.current.columns.contentsOpen, hook.result.current.card];
  return { hook, narrow, open };
}

describe("useReaderColumns in a window that gets narrower", () => {
  it("closes Contents when it was opened before the card", () => {
    const { hook, narrow, open } = setup();
    act(() => hook.result.current.columns.toggleContents());
    act(() => hook.result.current.columns.openCard());
    expect(open()).toEqual([true, true]);
    narrow();
    expect(open()).toEqual([false, true]);
  });

  it("closes the card when it was opened before Contents", () => {
    const { hook, narrow, open } = setup();
    act(() => hook.result.current.columns.openCard());
    act(() => hook.result.current.columns.toggleContents());
    expect(open()).toEqual([true, true]);
    narrow();
    expect(open()).toEqual([true, false]);
  });
});
