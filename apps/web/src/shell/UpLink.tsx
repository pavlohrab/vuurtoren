import { Link, type LinkProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { backTransition } from "./viewTransition.js";

/**
 * A link up a level (Back, All settings, Back to library). The app never walks history back,
 * so the link names its own way: the screen slides back. It replaces the screen, as the system
 * Back does (routerBackNav), so a later history Back never lands on it sliding the wrong way.
 */
export const UpLink = ((props: LinkProps & { className?: string; children: ReactNode }) => (
  <Link {...props} replace viewTransition={backTransition()} />
)) as unknown as typeof Link;
