/**
 * The sheet of More on a phone: the places without a tab, and under them what the top bar held on
 * the pages without one.
 */
import { Link } from "@tanstack/react-router";
import {
  BookText,
  ClipboardCheck,
  Command as CommandIcon,
  GraduationCap,
  MessagesSquare,
  Settings as SettingsIcon,
} from "lucide-react";
import { RowLink, Sheet } from "@app/ui";
import { DegradedSection } from "./DegradedIndicator.js";
import { SyncIndicator } from "./SyncIndicator.js";

/** Under an open More everything but the tab bar is inert. */
const allButTheTabs = () => [
  ...document.querySelectorAll(".shell > :not(.tabbar)"),
  ...[...document.body.children].filter((n) => !n.querySelector(".shell")),
];

export function MoreSheet({
  open,
  onOpenChange,
  talk,
  onPalette,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Talk needs an AI provider. */
  talk: boolean;
  onPalette: () => void;
}) {
  const close = () => onOpenChange(false);
  const places = [
    ["/grammar", "Grammar", <BookText key="g" size={18} />],
    ["/exam", "Exam", <ClipboardCheck key="e" size={18} />],
    ["/courses", "Courses", <GraduationCap key="c" size={18} />],
    ...(talk ? [["/talk", "Talk", <MessagesSquare key="t" size={18} />] as const] : []),
    ["/settings", "Settings", <SettingsIcon key="s" size={18} />],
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
                link={<Link to={to} viewTransition={false} onClick={close} />}
              />
            </li>
          ))}
        </ul>
        <SyncIndicator />
        <DegradedSection onLeave={close} />
        <ul className="k-list">
          <li>
            <RowLink
              icon={<CommandIcon size={18} />}
              label="Command menu"
              end={null}
              onOpen={() => {
                close();
                onPalette();
              }}
            />
          </li>
        </ul>
      </div>
    </Sheet>
  );
}
