/**
 * The sheet of More on a phone: the places without a tab, what the top bar held on the pages
 * without one, and, until Settings has them, support, feedback, the tour and the theme.
 */
import { Link } from "@tanstack/react-router";
import {
  BookText,
  ClipboardCheck,
  Command as CommandIcon,
  Compass,
  GraduationCap,
  Heart,
  MessagesSquare,
  Settings as SettingsIcon,
  TrendingUp,
} from "lucide-react";
import type { ReactNode } from "react";
import { RowLink, Sheet } from "@app/ui";
import { FeedbackMoreItem } from "../feedback/FeedbackSheet.js";
import { SUPPORT_URL } from "../support.js";
import { DegradedSection } from "./DegradedIndicator.js";
import { SyncIndicator } from "./SyncIndicator.js";
import { startTour } from "./Tour.js";

/** Under an open More everything but the tab bar is inert. */
const allButTheTabs = () => [
  ...document.querySelectorAll(".shell > :not(.tabbar)"),
  ...[...document.body.children].filter((n) => !n.querySelector(".shell")),
];

export function MoreSheet({
  open,
  onOpenChange,
  talk,
  themeIcon,
  themeLabel,
  onTheme,
  onPalette,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Talk needs an AI provider. */
  talk: boolean;
  themeIcon: ReactNode;
  themeLabel: string;
  onTheme: () => void;
  onPalette: () => void;
}) {
  const close = () => onOpenChange(false);
  const places = [
    ["/grammar", "Grammar", <BookText key="g" size={18} />],
    ["/exam", "Exam", <ClipboardCheck key="e" size={18} />],
    ["/courses", "Courses", <GraduationCap key="c" size={18} />],
    ...(talk ? [["/talk", "Talk", <MessagesSquare key="t" size={18} />] as const] : []),
    ["/settings", "Settings", <SettingsIcon key="s" size={18} />],
    ["/progress", "Progress", <TrendingUp key="p" size={18} />],
  ] as const;
  return (
    <Sheet
      kind="menu"
      live="tabs"
      aboveTabBar
      inertParts={allButTheTabs}
      open={open}
      onOpenChange={onOpenChange}
      label="More"
    >
      <div className="more" data-look="0.5">
        <ul className="k-list">
          {places.map(([to, label, icon]) => (
            <li key={to}>
              <RowLink
                icon={icon}
                label={
                  to === "/courses" ? (
                    <>
                      {label}{" "}
                      <span className="beta-tag" aria-hidden>
                        Beta
                      </span>
                    </>
                  ) : (
                    label
                  )
                }
                end={null}
                link={
                  <Link
                    to={to}
                    // Progress remembers that it was opened from here, so its back link
                    // leads back.
                    {...(to === "/progress" ? { search: { from: "more" } } : {})}
                    viewTransition={false}
                    onClick={close}
                  />
                }
              />
            </li>
          ))}
          <li>
            <RowLink
              icon={<Heart size={18} />}
              label="Support"
              end={null}
              link={<a href={SUPPORT_URL} target="_blank" rel="noreferrer" onClick={close} />}
            />
          </li>
          <FeedbackMoreItem onSelect={close} />
          <li>
            <RowLink
              icon={<Compass size={18} />}
              label="Show the tour"
              end={null}
              onOpen={() => {
                close();
                startTour();
              }}
            />
          </li>
          <li>
            <RowLink icon={themeIcon} label={themeLabel} end={null} onOpen={onTheme} />
          </li>
          <li>
            <RowLink
              icon={<CommandIcon size={18} />}
              label="Open command palette"
              end={null}
              onOpen={() => {
                close();
                onPalette();
              }}
            />
          </li>
        </ul>
        <SyncIndicator />
        <DegradedSection onLeave={close} />
      </div>
    </Sheet>
  );
}
