import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  BookText,
  ClipboardCheck,
  Ellipsis,
  GraduationCap,
  Heart,
  Languages,
  MessagesSquare,
  Dumbbell,
  Settings as SettingsIcon,
} from "lucide-react";
import { memo, type ReactNode, type RefObject } from "react";
import { Logo } from "@app/ui";
import { plural } from "../format.js";
import { SUPPORT_URL } from "../support.js";
import { FeedbackDot, FeedbackNavItem } from "../feedback/FeedbackSheet.js";
import { ResizeHandle, type PanelSize } from "./PanelResize.js";

export interface SidebarNavProps {
  collapsed: boolean;
  size: PanelSize;
  onResizing: (on: boolean) => void;
  room: "library" | "words" | null;
  onPractice: boolean;
  native: boolean;
  reviewDue: number | undefined;
  practiceDue: number | undefined;
  talk: boolean;
  moreButton: RefObject<HTMLButtonElement | null>;
  moreOpen: boolean;
  setMoreOpen: (open: boolean) => void;
}

/** The sidebar (the phone's tab bar). Memo'd: the word panel opening doesn't redraw it. */
export const SidebarNav = memo(function SidebarNav({
  collapsed: sidebarCollapsed,
  size: sidebarSize,
  onResizing: setResizing,
  room,
  onPractice,
  native,
  reviewDue,
  practiceDue,
  talk,
  moreButton,
  moreOpen,
  setMoreOpen,
}: SidebarNavProps) {
  return (
    <nav className="sidebar" aria-label="Main">
      {sidebarCollapsed ? null : (
        <ResizeHandle
          size={sidebarSize}
          grows="right"
          label="Sidebar width"
          onResizing={setResizing}
        />
      )}
      <Link to="/" className="sidebar-brand" aria-label="Vuurtoren, Today">
        <Logo size={26} className="brand-logo" title="Vuurtoren" />
        <span className="beta-tag">Beta</span>
      </Link>
      {/* Library, Words and Practice, then the quieter places; on a phone: Library · Words ·
          Practice · More. */}
      <NavLink
        to="/library"
        label="Library"
        icon={<BookOpen size={18} />}
        active={room === "library"}
      />
      {/* Words opens on its home: the review first, then your level and your list. */}
      <NavLink
        to="/words"
        label="Words"
        icon={<Languages size={18} />}
        active={room === "words" && !onPractice}
        badge={native ? reviewDue : undefined}
        badgeNoun="card"
        badgeWhere="Review"
      />
      <NavLink
        to="/practice"
        label="Practice"
        icon={<Dumbbell size={18} />}
        active={onPractice}
        badge={practiceDue}
        badgeNoun="exercise"
        badgeWhere="Practice"
      />
      <div className="nav-divider" role="separator" />
      <NavLink to="/grammar" label="Grammar" icon={<BookText size={18} />} secondary />
      <NavLink to="/exam" label="Exam" icon={<ClipboardCheck size={18} />} secondary />
      <NavLink to="/courses" label="Courses" icon={<GraduationCap size={18} />} secondary beta />
      {talk ? (
        <NavLink to="/talk" label="Talk" icon={<MessagesSquare size={18} />} secondary />
      ) : null}
      <div className="nav-spacer" />
      {/* Support: a plain link out, also in the phone's More sheet. */}
      <a
        href={SUPPORT_URL}
        target="_blank"
        rel="noreferrer"
        className="nav-link nav-link--secondary"
        title="Support Vuurtoren"
      >
        <Heart size={18} />
        <span className="nav-label">Support</span>
      </a>
      <FeedbackNavItem />
      <NavLink to="/settings" label="Settings" icon={<SettingsIcon size={18} />} secondary />
      <button
        ref={moreButton}
        type="button"
        className="nav-link nav-more"
        aria-expanded={moreOpen}
        aria-controls="nav-more-sheet"
        onClick={() => setMoreOpen(!moreOpen)}
      >
        <span className="nav-icon">
          <Ellipsis size={18} />
        </span>
        <span className="nav-label">More</span>
        <FeedbackDot />
      </button>
    </nav>
  );
});

export type FixedRoute =
  | "/"
  | "/library"
  | "/practice"
  | "/review"
  | "/courses"
  | "/talk"
  | "/words"
  | "/grammar"
  | "/exam"
  | "/progress"
  | "/settings";

function NavLink({
  to,
  label,
  icon,
  badge,
  badgeNoun = "exercise",
  badgeWhere = "Practice",
  active,
  secondary,
  beta,
}: {
  to: FixedRoute;
  label: string;
  icon: ReactNode;
  badge?: number | undefined;
  /** What the badge counts ("exercise", "card") and where they are due. */
  badgeNoun?: string;
  badgeWhere?: string;
  /** Marked as the current place (a room spans several routes); else by its own route. */
  active?: boolean;
  /** Folded into the phone tab bar's More sheet. */
  secondary?: boolean;
  /** A place still in the works: "Beta" beside its name (not part of the link's name). */
  beta?: boolean;
}) {
  const className = secondary ? "nav-link nav-link--secondary" : "nav-link";
  return (
    <Link
      to={to}
      className={className}
      title={label}
      activeOptions={{ exact: active !== undefined, includeSearch: false }}
      // A tab changes the content at once; only its pill moves.
      viewTransition={false}
      data-active={active || undefined}
      aria-current={active ? "page" : undefined}
    >
      <span className="nav-icon">{icon}</span>
      <span className="nav-label">{label}</span>
      {beta ? (
        <span className="beta-tag" aria-hidden>
          Beta
        </span>
      ) : null}
      {badge ? (
        <span
          className="nav-badge"
          aria-label={`${plural(badge, badgeNoun)} due`}
          title={`${plural(badge, badgeNoun)} due in ${badgeWhere}`}
        >
          {badge}
        </span>
      ) : null}
    </Link>
  );
}
