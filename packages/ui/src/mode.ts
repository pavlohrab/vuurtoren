import { createContext, useContext } from "react";

/**
 * True in native mode (Vuurtoren holds the cards): Add, deck and card controls are worded
 * without Anki. Provided by the app shell.
 */
export const NativeModeContext = createContext(false);

export const useNativeMode = (): boolean => useContext(NativeModeContext);

/**
 * False until the app knows which mode it is in (the profile has loaded). Native mode reads
 * as false before then, so a screen that words itself by mode waits for this.
 */
export const NativeModeKnownContext = createContext(true);

export const useNativeModeKnown = (): boolean => useContext(NativeModeKnownContext);

/**
 * True in the computer's layout, as `data-frame="computer"` says in the stylesheets. Provided by
 * the app shell. A page without the shell has the phone's head.
 */
export const ComputerFrameContext = createContext(false);
