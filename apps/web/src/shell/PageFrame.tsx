import { createContext, type ReactNode, useContext } from "react";
import { ComputerFrameContext } from "@app/ui";
import { useIsComputer } from "./isComputer.js";

/** True for a screen in the shell's `<main>`, where `AppShell` sets it. */
export const InShellContext = createContext(false);

/**
 * Whether a page stands on the sheet where the shell's frame does not say it: in the reader, whose
 * frame looks at the width alone, so that a phone on its side has a computer's; and `alone`, with
 * no shell around it.
 */
export function useOnSheet(alone = false): boolean {
  const frame = useContext(ComputerFrameContext);
  const computer = useIsComputer(false);
  return computer && (alone || frame);
}

/** Gives the page in it the frame that `useOnSheet` found. */
export function PageFrame({ sheet, children }: { sheet: boolean; children: ReactNode }) {
  return <ComputerFrameContext.Provider value={sheet}>{children}</ComputerFrameContext.Provider>;
}
