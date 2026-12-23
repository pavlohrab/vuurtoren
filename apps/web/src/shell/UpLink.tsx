import { Link, useRouter, type LinkProps } from "@tanstack/react-router";
import type { MouseEvent, ReactNode } from "react";
import { backTransition, previousHref } from "./viewTransition.js";

type Props = LinkProps & {
  className?: string;
  children: ReactNode;
  onClick?: (e: MouseEvent<HTMLAnchorElement>) => void;
};

/**
 * A link up a level (Back, All settings, Back to library); the screen slides back. When the
 * entry before is where it leads, it goes history back, so the browser's Back is never a dead
 * press. Otherwise it replaces the screen, as the system Back does (routerBackNav), so a later
 * history Back never lands on it sliding the wrong way.
 */
export const UpLink = ((props: Props) => {
  const router = useRouter();
  const up = (e: MouseEvent<HTMLAnchorElement>) => {
    props.onClick?.(e);
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.altKey || e.ctrlKey || e.shiftKey)
      return;
    if (previousHref(router.history) !== router.buildLocation(props as never).href) return;
    e.preventDefault();
    router.history.back();
  };
  return <Link {...props} onClick={up} replace viewTransition={backTransition()} />;
}) as unknown as typeof Link;

/**
 * UpLink's move for a button that goes up a level after its work: history back when the entry
 * before is the target, else a replace that slides back.
 */
export function useGoUp(): (to: "/" | "/library") => void {
  const router = useRouter();
  return (to) => {
    if (previousHref(router.history) === router.buildLocation({ to }).href) router.history.back();
    else void router.navigate({ to, replace: true, viewTransition: backTransition() });
  };
}
