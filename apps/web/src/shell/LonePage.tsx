/**
 * The page of an error or a start that needs the person: the page head, what happened, and what
 * to do. These show before the app has its data, so it needs no services and no query.
 */
import type { ReactNode } from "react";
import { PageHead } from "@app/ui";
import { currentDevice } from "../platform/index.js";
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
  return (
    <Page className="page page--list lone" data-look="0.5">
      <PageHead title={title} />
      {children}
    </Page>
  );
}

/** Where the person's data is, as a sentence says it. */
export function onThisDevice(): string {
  const { kind } = currentDevice();
  if (kind === "android") return "on this phone";
  return kind === "desktop" ? "on this computer" : "in this browser";
}
