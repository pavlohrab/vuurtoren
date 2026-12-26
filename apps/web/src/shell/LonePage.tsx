/**
 * The page of an error or a start that needs the person: the page head, what happened, and what
 * to do. These show before the app has its data, so it needs no services and no query.
 */
import { type ReactNode, useContext, useEffect } from "react";
import { ComputerFrameContext, PageSheet } from "@app/ui";
import { currentDevice } from "../platform/index.js";
import { sheetBars } from "../theme.js";
import { PageFrame, useOnSheet } from "./PageFrame.js";
import "./lonePage.css";

export function LonePage({
  title,
  children,
  alone = false,
}: {
  title: string;
  children: ReactNode;
  /** Nothing of the app is around it, so it is the page's main part itself. */
  alone?: boolean;
}) {
  const Page = alone ? "main" : "div";
  const sheet = useOnSheet(alone);
  // A phone on its side in the reader has a computer's frame, and its page there has no sheet.
  const phoneSheet = !useContext(ComputerFrameContext) || alone;
  // The shell does this for the pages in it.
  useEffect(() => {
    if (!alone || sheet) return;
    sheetBars(true);
    return () => sheetBars(false);
  }, [alone, sheet]);
  return (
    <Page
      className="page page--list lone"
      data-look="0.5"
      // As the shell has it, for the styles of the head.
      data-frame={alone && sheet ? "computer" : undefined}
    >
      <PageFrame sheet={sheet}>
        <PageSheet title={title} phoneSheet={phoneSheet}>
          {children}
        </PageSheet>
      </PageFrame>
    </Page>
  );
}

/** Where the person's data is, as a sentence says it. */
export function onThisDevice(): string {
  const { kind } = currentDevice();
  if (kind === "android") return "on this phone";
  return kind === "desktop" ? "on this computer" : "in this browser";
}
