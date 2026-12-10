import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

/** An empty list is an invitation: say what goes here and give the next step. */
export function EmptyState({
  icon,
  title,
  children,
  action,
  className,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center rounded-card border border-dashed border-line-strong px-6 py-12 text-center", className)}>
      <div className="mb-4 grid size-12 place-items-center rounded-2xl bg-patina-tint text-patina-strong">{icon}</div>
      <h3 className="text-lg font-semibold">{title}</h3>
      {children ? <p className="mt-1.5 max-w-sm text-[15px] leading-relaxed text-ink-soft">{children}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("animate-pulse rounded-card bg-sunken", className)} />;
}

/** Inline error with a retry, for list fetches that failed. */
export function InlineError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-control bg-signal-tint px-4 py-3 text-sm text-signal-strong">
      <span>{message}</span>
      <button type="button" onClick={onRetry} className="rounded font-semibold underline underline-offset-4">
        Try again
      </button>
    </div>
  );
}
