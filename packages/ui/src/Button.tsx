import type { ComponentProps } from "react";
import { cn } from "./cn.js";

export interface ButtonProps extends ComponentProps<"button"> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "md" | "sm" | "lg";
  /** Square icon-only button; pass an aria-label. */
  icon?: boolean;
  /** It works: it keeps the focus, says so, and can't be used again until it is done. */
  busy?: boolean;
}

/** Button with primary / secondary / ghost / danger (destructive) variants. Focus ring comes from the global :focus-visible rule. */
export function Button({
  variant = "secondary",
  size = "md",
  icon = false,
  busy = false,
  disabled,
  onClick,
  className,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "k-btn",
        `k-btn--${variant}`,
        size === "sm" && "k-btn--sm",
        size === "lg" && "k-btn--lg",
        icon && "k-btn--icon",
        className,
      )}
      {...rest}
      // A browser takes the focus from a button that is turned off.
      disabled={disabled && !busy}
      {...(busy ? { "aria-disabled": true, "aria-busy": true } : {})}
      onClick={busy ? (e) => e.preventDefault() : onClick}
    />
  );
}
