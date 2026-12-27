import { type AnyRouter, useRouter } from "@tanstack/react-router";
import { useCallback } from "react";
import { levelUp, tabRoot } from "../../shell/backStack.js";
import { pageOf } from "../../shell/pages.js";
import { backTransition, previousHref } from "../../shell/viewTransition.js";

const pathOf = (href: string) => pageOf(href.split(/[?#]/)[0]!);

/**
 * Leaves a lesson for the page it was opened from: the one its address names (`from`), the topic
 * of a grammar lesson, or the page before when the address opened the lesson itself (`opened`).
 * As a link up does, it goes history back when that page is the entry before, else it takes the
 * lesson's place. True when that is the page the lesson runs on: it then shows its start.
 */
export function useLeaveLesson(): (opened?: boolean) => boolean {
  const router: AnyRouter = useRouter();
  // The same function at every render, so that an effect can name it.
  return useCallback(
    (opened = false) => {
      const { pathname, search, href: here } = router.state.location;
      const page = pageOf(pathname);
      const before = previousHref(router.history);
      const up = levelUp(pathname, search);
      if (!up && opened && page === "/practice" && before !== undefined && before !== here) {
        router.history.back();
        return pathOf(before) === page;
      }
      const to = up ?? { to: page === "/practice" ? page : tabRoot(pathname, search) };
      const { href } = router.buildLocation(to as never);
      if (href !== here) {
        if (before === href) router.history.back();
        else void router.navigate({ ...to, replace: true, viewTransition: backTransition() });
      }
      return pathOf(href) === page;
    },
    [router],
  );
}
