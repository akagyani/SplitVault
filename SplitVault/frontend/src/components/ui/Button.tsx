import { LoaderCircle } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";

import { cn } from "@/lib/cn";

export type ButtonVariant = "primary" | "dark" | "danger" | "marigold" | "outline" | "soft" | "ghost";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a spinner in place of the icon and blocks clicks. The label stays so the button doesn't jump. */
  loading?: boolean;
  icon?: ReactNode;
  fullWidth?: boolean;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-patina text-white hover:bg-patina-strong",
  dark: "bg-ink text-white hover:bg-ink-hover",
  danger: "bg-signal text-white hover:bg-signal-strong",
  marigold: "bg-marigold text-ink hover:bg-marigold-strong",
  outline: "border border-line-strong bg-surface text-ink hover:bg-sunken",
  soft: "bg-patina-tint text-patina-strong hover:bg-[#cde8e0]",
  ghost: "text-ink-soft hover:bg-sunken hover:text-ink",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-9 gap-1.5 px-3 text-sm",
  md: "h-11 gap-2 px-4 text-[15px]",
  lg: "h-13 gap-2.5 px-6 text-base",
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading = false, icon, fullWidth, className, children, disabled, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-control font-semibold whitespace-nowrap transition-colors active:translate-y-px",
        "disabled:cursor-not-allowed disabled:opacity-55",
        loading && "disabled:cursor-progress disabled:opacity-100",
        VARIANTS[variant],
        SIZES[size],
        fullWidth && "w-full",
        className,
      )}
      {...rest}
    >
      {loading ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
});
