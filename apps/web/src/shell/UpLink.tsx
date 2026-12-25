import type { LucideIcon } from "lucide-react";
import { Link, useParams, useRouter, type LinkProps } from "@tanstack/react-router";
import type { MouseEvent, ReactNode } from "react";
import { backFromText } from "./textOrigin.js";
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
export function useGoUp(): (to: "/" | "/library" | Target) => void {
  const router = useRouter();
  return (to) => {
    const target = (typeof to === "string" ? { to } : to) as Target;
    if (previousHref(router.history) === router.buildLocation(target).href) router.history.back();
    else void router.navigate({ ...target, replace: true, viewTransition: backTransition() });
  };
}

/** One address as the type of any: the origin is read at run time, and the full type is slow. */
type Target = { to: "/" };

/** Where the text of this page was opened from, for a link: its target, its name and its icon. */
export function useTextOrigin(): { target: Target; name: string; icon: LucideIcon } {
  const { textId } = useParams({ strict: false });
  const { to, search, name, icon } = backFromText(textId);
  return { target: { to, ...(search ? { search } : {}) } as Target, name, icon };
}

/** The way back from the text of this page; `children` and `label` get the name of its place. */
export function TextUpLink({
  children,
  label,
  ...link
}: {
  children: (place: string) => ReactNode;
  label?: (place: string) => string;
  className: string;
  tabIndex?: number;
}) {
  const { target, name } = useTextOrigin();
  return (
    <UpLink {...target} {...link} {...(label ? { "aria-label": label(name) } : {})}>
      {children(name)}
    </UpLink>
  );
}
