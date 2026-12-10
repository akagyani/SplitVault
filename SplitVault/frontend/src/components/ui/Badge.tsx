import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

export type BadgeTone = "success" | "pending" | "neutral" | "danger" | "solid";

const TONES: Record<BadgeTone, string> = {
  success: "bg-patina-tint text-patina-strong",
  pending: "bg-marigold-tint text-marigold-ink",
  neutral: "bg-sunken text-ink-soft",
  danger: "bg-signal-tint text-signal-strong",
  solid: "bg-ink text-white",
};

export function Badge({
  tone = "neutral",
  icon,
  children,
  className,
}: {
  tone?: BadgeTone;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs leading-none font-semibold whitespace-nowrap",
        TONES[tone],
        className,
      )}
    >
      {icon}
      {children}
    </span>
  );
}
