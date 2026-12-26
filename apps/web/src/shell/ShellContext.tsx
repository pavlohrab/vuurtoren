import { createContext, useContext, useEffect } from "react";
import type { ReaderMode } from "@app/ui";

/** What the top bar shows; screens publish it with usePageHeader. */
export interface PageHeader {
  title: string;
  /** Render the title as the page's h1 (only for pages without an in-page heading). */
  heading?: boolean;
  /** Breadcrumb before the title, e.g. the course of a unit. */
  parent?: { label: string; to: string } | null;
  /**
   * Keep the title in the top bar while the page's own h1 is in view. Only for a title that
   * says something else than the h1 (Home's date next to its greeting).
   */
  always?: boolean;
}

export interface ShellState {
  setHeader(header: PageHeader | null): void;
  /** No tab bar, top bar or sidebar until the returned function is called. */
  holdMenusOff(): () => void;
  /** No top bar until the returned function is called. */
  holdTopBarOff(): () => void;
  /** Menus on a page that has none; returns the way back. */
  showMenus(): () => void;
  mode: ReaderMode;
  setMode(mode: ReaderMode): void;
  /** The computer's sidebar, for the button in the reader's bar. */
  sidebarCollapsed: boolean;
  toggleSidebar(): void;
  /** DOM node of the inspector panel body; pages portal their inspector into it. */
  inspectorEl: HTMLElement | null;
  /** Reader pages declare they use the inspector; it opens (slides in) when a word is chosen. */
  setInspectorAvailable(available: boolean): void;
  inspectorOpen: boolean;
  setInspectorOpen(open: boolean): void;
  /** The width of the reader's Contents column beside the text, 0 without one (columns.ts). */
  contentsWidth: number;
  setContentsColumn(open: boolean): void;
  /** The width of the word card beside the text, 0 while it is closed. */
  cardWidth: number;
  /** The room for the text and both columns, in px; 0 before a column was open. */
  readerRoom: number;
  /** The reader's two columns can stand open together (columns.ts). */
  bothFit: boolean;
}

export const ShellContext = createContext<ShellState | null>(null);

/** Access shell state (header, reading mode, inspector). */
export function useShell(): ShellState {
  const s = useContext(ShellContext);
  if (!s) throw new Error("useShell must be used inside <AppShell>");
  return s;
}

/** Publish the top-bar content for the current screen; cleared on unmount. */
export function usePageHeader(title: string, extra: Omit<PageHeader, "title"> = {}): void {
  const { setHeader } = useShell();
  const { heading = false, always = false } = extra;
  const parentLabel = extra.parent?.label;
  const parentTo = extra.parent?.to;
  useEffect(() => {
    const parent = parentLabel && parentTo ? { label: parentLabel, to: parentTo } : null;
    setHeader({ title, heading, parent, always });
    return () => setHeader(null);
  }, [setHeader, title, heading, always, parentLabel, parentTo]);
}
