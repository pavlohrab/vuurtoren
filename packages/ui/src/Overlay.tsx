import * as RDialog from "@radix-ui/react-dialog";
import * as RPopover from "@radix-ui/react-popover";
import * as RTooltip from "@radix-ui/react-tooltip";
import { type CSSProperties, type ReactNode, useRef } from "react";
import { useFocusBack } from "./focusBack.js";

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  /**
   * For a dialog that confirms a loss: an alertdialog with the focus on the button marked
   * `data-dialog-cancel`, so Enter does not confirm.
   */
  alert?: boolean;
  /** The 0.5.0 look, for a screen that has moved to it: the dialog itself gets `data-look`. */
  look?: "0.5";
  children?: ReactNode;
}

/**
 * Modal dialog with focus trap, Esc to close and a required accessible title. The screen opens it,
 * so Radix knows no trigger to give the focus back to, and we do that.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  alert = false,
  look,
  children,
}: DialogProps) {
  const giveBack = useFocusBack(open);
  return (
    <RDialog.Root open={open} onOpenChange={onOpenChange}>
      <RDialog.Portal>
        <RDialog.Overlay className="k-overlay" data-rm-fade="" />
        <RDialog.Content
          className="k-dialog"
          data-rm-fade=""
          data-look={look}
          {...(alert
            ? {
                role: "alertdialog",
                onOpenAutoFocus: (e: Event) => {
                  const cancel = (e.currentTarget as Element).querySelector<HTMLElement>(
                    "[data-dialog-cancel]",
                  );
                  if (!cancel) return;
                  e.preventDefault();
                  cancel.focus();
                },
              }
            : {})}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            giveBack();
          }}
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <RDialog.Title className="k-dialog-title">{title}</RDialog.Title>
          {description ? (
            <RDialog.Description className="k-dialog-desc">{description}</RDialog.Description>
          ) : null}
          {children}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  );
}

export interface PopoverProps {
  trigger: ReactNode;
  children: ReactNode;
  align?: "start" | "center" | "end";
  /** Controlled open state (optional). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Accessible name of the popover content. */
  label?: string;
  className?: string;
  /** Where the focus goes on close: `preventDefault` keeps it off the trigger. */
  onCloseAutoFocus?: (e: Event) => void;
}

/** Popover anchored to a trigger element (the trigger must accept a ref and props). */
export function Popover({
  trigger,
  children,
  align = "start",
  open,
  onOpenChange,
  label,
  className,
  onCloseAutoFocus,
}: PopoverProps) {
  return (
    <RPopover.Root
      {...(open !== undefined ? { open } : {})}
      {...(onOpenChange ? { onOpenChange } : {})}
    >
      <RPopover.Trigger asChild>{trigger}</RPopover.Trigger>
      <RPopover.Portal>
        <RPopover.Content
          className={className ? `k-popover ${className}` : "k-popover"}
          data-rm-fade=""
          align={align}
          sideOffset={6}
          collisionPadding={12}
          {...(label ? { "aria-label": label } : {})}
          {...(onCloseAutoFocus ? { onCloseAutoFocus } : {})}
        >
          {children}
        </RPopover.Content>
      </RPopover.Portal>
    </RPopover.Root>
  );
}

export interface AnchoredPopoverProps {
  /** Element to place the popover next to (e.g. a margin mark); null closes it. */
  anchor: HTMLElement | null;
  onClose: () => void;
  /** Accessible name of the popover (it is a non-modal dialog). */
  label: string;
  /**
   * Where to place the popover, when not next to `anchor` itself (e.g. under the line of the
   * words it explains). `anchor` still gets the focus back after Esc.
   */
  measure?: () => DOMRect;
  side?: "top" | "right" | "bottom" | "left";
  align?: "start" | "center" | "end";
  className?: string;
  /** Custom properties for the popover (e.g. the reading theme of the text it sits on). */
  style?: CSSProperties;
  /**
   * A press outside closes the popover (the default). False when the caller decides itself
   * (a press that becomes a scroll should leave it open).
   */
  closeOnPressOutside?: boolean;
  /** The popover stays inside this element (flipping side if it must), not only the window. */
  collisionBoundary?: Element | null;
  /** The id of what describes the popover (its `aria-describedby`). */
  describedBy?: string;
  children: ReactNode;
}

/**
 * A popover opened by the app (not by a trigger it owns), placed next to `anchor`. Esc and
 * outside clicks close it, and focus goes back to the anchor. A null anchor closes it where it
 * was, as it was.
 */
export function AnchoredPopover({
  anchor,
  onClose,
  label,
  measure,
  side = "right",
  align = "start",
  className,
  style,
  closeOnPressOutside = true,
  collisionBoundary,
  describedBy,
  children,
}: AnchoredPopoverProps) {
  const escaped = useRef(false);
  // The anchor is already null when the popover finishes closing: keep the last one.
  const last = useRef<HTMLElement | null>(null);
  if (anchor) last.current = anchor;
  // Its last box and what it showed too: a closing popover stays where it was, as it was, until
  // its close animation ends, never at the window's top-left corner (where an empty box would
  // put it) and never a size smaller (a pane that closed with it).
  const lastBox = useRef<DOMRect | null>(null);
  const shown = useRef<ReactNode>(children);
  if (anchor) shown.current = children;
  // And the box it kept inside: a bar's page box goes with its selection, and a closing bar
  // would shift to fit the window instead.
  const boundary = useRef(collisionBoundary);
  if (anchor) boundary.current = collisionBoundary;
  const inside = anchor ? collisionBoundary : boundary.current;
  const measureNow = () => {
    if (!anchor) return lastBox.current ?? new DOMRect();
    const r = measure ? measure() : anchor.getBoundingClientRect();
    if (r.width > 0 || r.height > 0 || r.x !== 0 || r.y !== 0) lastBox.current = r;
    return r;
  };
  const live = useRef(measureNow);
  live.current = measureNow;
  // A new reference when the anchor or its box changes (a new selection, a longer one), so Radix
  // places the popover again; the same one otherwise, and while it closes, so it never starts
  // over from the corner for a frame. Closed, it answers the last box (measureNow).
  const ref = useRef<{
    current: { getBoundingClientRect: () => DOMRect; contextElement?: Element };
  }>({ current: { getBoundingClientRect: () => live.current() } }).current;
  const placedFor = useRef<{ el: HTMLElement; box: DOMRect } | null>(null);
  if (anchor) {
    const box = measureNow();
    const was = placedFor.current;
    const same =
      was?.el === anchor &&
      was.box.x === box.x &&
      was.box.y === box.y &&
      was.box.width === box.width &&
      was.box.height === box.height;
    if (!same) {
      ref.current = { getBoundingClientRect: () => live.current(), contextElement: anchor };
      placedFor.current = { el: anchor, box };
    }
  }
  return (
    <RPopover.Root open={anchor !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <RPopover.Anchor virtualRef={ref} />
      <RPopover.Portal>
        <RPopover.Content
          className={className ? `k-popover ${className}` : "k-popover"}
          data-rm-fade=""
          side={side}
          align={align}
          sideOffset={8}
          collisionPadding={12}
          {...(inside ? { collisionBoundary: inside } : {})}
          aria-label={label}
          {...(describedBy ? { "aria-describedby": describedBy } : {})}
          {...(style ? { style } : {})}
          {...(closeOnPressOutside
            ? {}
            : { onPointerDownOutside: (e: Event) => e.preventDefault() })}
          onEscapeKeyDown={() => {
            escaped.current = true;
          }}
          onCloseAutoFocus={(e) => {
            // Back to the anchor after Esc; a click elsewhere keeps its own focus.
            e.preventDefault();
            if (escaped.current) last.current?.focus();
            escaped.current = false;
          }}
        >
          {anchor ? children : shown.current}
        </RPopover.Content>
      </RPopover.Portal>
    </RPopover.Root>
  );
}

/** Wrap the app once so tooltips share their open delay. */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return <RTooltip.Provider delayDuration={300}>{children}</RTooltip.Provider>;
}

export interface TooltipProps {
  content: ReactNode;
  children: ReactNode;
  side?: "top" | "right" | "bottom" | "left";
}

/** Tooltip around a focusable child. Requires a TooltipProvider ancestor. */
export function Tooltip({ content, children, side = "top" }: TooltipProps) {
  return (
    <RTooltip.Root>
      {/* The focus that a dialog gives back to a neighbor would open it (focusBack.ts). */}
      <RTooltip.Trigger asChild data-tip="">
        {children}
      </RTooltip.Trigger>
      <RTooltip.Portal>
        <RTooltip.Content className="k-tooltip" data-rm-fade="" side={side} sideOffset={6}>
          {content}
        </RTooltip.Content>
      </RTooltip.Portal>
    </RTooltip.Root>
  );
}
