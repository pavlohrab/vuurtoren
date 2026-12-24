import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  BookText,
  ClipboardCheck,
  Command as CommandIcon,
  Dumbbell,
  GraduationCap,
  Heart,
  Languages,
  Lighthouse,
  MessagesSquare,
  PanelLeft,
  Search,
  Settings as SettingsIcon,
  TrendingUp,
} from "lucide-react";
import { memo, type ReactNode, type RefObject } from "react";
import { Button, Logo } from "@app/ui";
import { NEW_TEXTS } from "../texts050.js";
import { SUPPORT_URL } from "../support.js";
import { FeedbackNavItem } from "../feedback/FeedbackSheet.js";
import { DegradedIndicator } from "./DegradedIndicator.js";
import { ResizeHandle, type PanelSize } from "./PanelResize.js";
import { SyncIndicator } from "./SyncIndicator.js";
import type { Tab } from "./pages.js";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
const PALETTE_KEY = isMac ? "⌘K" : "Ctrl K";

export interface SidebarNavProps {
  collapsed: boolean;
  size: PanelSize;
  onResizing: (on: boolean) => void;
  /** The place of the current page, to mark it. */
  here: Tab | "progress" | null;
  talk: boolean;
  /** Items left today, on Today's link; null for no number. */
  left: number | null;
  /** The page has no top bar, so the foot holds the sync line, Collapse, the palette and theme. */
  foot: boolean;
  onCollapse: () => void;
  /** Under 1200 px: a column of signs, which opens with its labels over the page. */
  signs: boolean;
  over: boolean;
  onOver: () => void;
  /** A place was chosen. */
  onChoice: () => void;
  sidebar: RefObject<HTMLElement | null>;
  onPalette: () => void;
  theme: string;
  themeIcon: ReactNode;
  onTheme: () => void;
}

/** The computer's sidebar. Memo'd: the word panel opening doesn't redraw it. */
export const SidebarNav = memo(function SidebarNav({
  collapsed,
  size,
  onResizing,
  here,
  talk,
  left,
  foot,
  onCollapse,
  signs,
  over,
  onOver,
  onChoice,
  sidebar,
  onPalette,
  theme,
  themeIcon,
  onTheme,
}: SidebarNavProps) {
  const expand = (
    <Button
      variant="ghost"
      size="sm"
      icon
      className="side-collapse"
      aria-label={over ? "Collapse the sidebar" : "Expand the sidebar"}
      aria-expanded={over}
      onClick={onOver}
    >
      <PanelLeft size={16} />
    </Button>
  );
  return (
    <nav
      ref={sidebar}
      className="sidebar"
      aria-label="Main"
      onClick={(e) => {
        if ((e.target as Element).closest("a, .nav-link")) onChoice();
      }}
    >
      {collapsed ? null : (
        <ResizeHandle size={size} grows="right" label="Sidebar width" onResizing={onResizing} />
      )}
      {/* Scrolls in a short window; Settings and the foot stay. */}
      <div className="sidebar-scroll">
        <Link to="/" className="sidebar-brand" aria-label="Vuurtoren, Today">
          <Logo size={26} className="brand-logo" title="Vuurtoren" />
          <span className="beta-tag">Beta</span>
        </Link>
        <NavLink
          to="/"
          label="Today"
          icon={<Lighthouse size={18} />}
          active={here === "today"}
          count={left}
        />
        <NavLink
          to="/library"
          label="Library"
          icon={<BookOpen size={18} />}
          active={here === "library"}
        />
        {/* Words opens on its home: the review first, then your level and your list. */}
        <NavLink
          to="/words"
          label="Words"
          icon={<Languages size={18} />}
          active={here === "words"}
        />
        <NavLink
          to="/practice"
          label="Practice"
          icon={<Dumbbell size={18} />}
          active={here === "practice"}
        />
        <NavLink
          to="/progress"
          label="Progress"
          icon={<TrendingUp size={18} />}
          active={here === "progress"}
        />
        <div className="nav-divider" role="separator" />
        <NavLink to="/grammar" label="Grammar" icon={<BookText size={18} />} />
        <NavLink to="/exam" label="Exam" icon={<ClipboardCheck size={18} />} />
        <NavLink to="/courses" label="Courses" icon={<GraduationCap size={18} />} beta />
        {talk ? <NavLink to="/talk" label="Talk" icon={<MessagesSquare size={18} />} /> : null}
        <div className="nav-spacer" />
        {/* Support: a plain link out, also in the phone's More sheet. */}
        <a
          href={SUPPORT_URL}
          target="_blank"
          rel="noreferrer"
          className="nav-link"
          title="Support Vuurtoren"
        >
          <Heart size={18} />
          <span className="nav-label">Support</span>
        </a>
        <FeedbackNavItem />
      </div>
      <NavLink to="/settings" label="Settings" icon={<SettingsIcon size={18} />} />
      {foot ? (
        <>
          <div className="side-sync">
            <SyncIndicator />
            <DegradedIndicator />
          </div>
          <div className="side-foot">
            {signs ? (
              expand
            ) : (
              <Button
                variant="ghost"
                size="sm"
                icon
                className="side-collapse"
                aria-label={collapsed ? "Expand the sidebar" : "Collapse the sidebar"}
                aria-expanded={!collapsed}
                onClick={onCollapse}
              >
                <PanelLeft size={16} />
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              className="topbar-palette"
              aria-label={`Command menu (${PALETTE_KEY})`}
              onClick={onPalette}
            >
              {/* The column of signs has the sign, and with its labels only the key. */}
              {over ? null : signs || collapsed ? (
                <Search size={16} />
              ) : isMac ? (
                <CommandIcon size={14} />
              ) : null}
              <kbd className="topbar-kbd">{PALETTE_KEY}</kbd>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              icon
              aria-label={`Theme: ${theme}. Switch theme`}
              title={`Theme: ${theme}`}
              onClick={onTheme}
            >
              {themeIcon}
            </Button>
          </div>
        </>
      ) : signs ? (
        <div className="side-foot">{expand}</div>
      ) : null}
    </nav>
  );
});

type FixedRoute =
  | "/"
  | "/library"
  | "/practice"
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
  count,
  active,
  beta,
}: {
  to: FixedRoute;
  label: string;
  icon: ReactNode;
  /** Items left today. */
  count?: number | null;
  /** Marked as the current place (a room spans several routes); else by its own route. */
  active?: boolean;
  /** A place still in the works: "Beta" beside its name (not part of the link's name). */
  beta?: boolean;
}) {
  return (
    <Link
      to={to}
      className="nav-link"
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
      {count ? (
        <span
          className="nav-badge"
          role="img"
          aria-label={NEW_TEXTS.leftToday(count)}
          title={NEW_TEXTS.leftToday(count)}
        >
          {count}
        </span>
      ) : null}
    </Link>
  );
}
