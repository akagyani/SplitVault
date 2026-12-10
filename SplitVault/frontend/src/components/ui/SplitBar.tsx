import { cn } from "@/lib/cn";

export interface SplitBarProps {
  /** Number of shares the pool is divided into (one segment each, up to 12; more become one bar). */
  shares: number;
  /** Shares' worth of money collected so far; fractional while a share is partly paid. */
  paidShares: number;
  tone?: "patina" | "muted";
  /** Fill the segments in one after another (used once, on the landing preview). */
  reveal?: boolean;
  label: string;
  className?: string;
}

const MAX_SEGMENTS = 12;

/**
 * Funding progress drawn as the thing it is: a pool cut into equal shares. Each segment fills as
 * its share is paid, so "3 of 4 paid" can be read at a glance.
 */
export function SplitBar({ shares, paidShares, tone = "patina", reveal = false, label, className }: SplitBarProps) {
  const segments = Math.max(1, Math.min(MAX_SEGMENTS, Math.round(shares)));
  const continuous = shares > MAX_SEGMENTS;
  const total = continuous ? 1 : segments;
  const paid = continuous ? Math.min(1, paidShares / Math.max(1, shares)) : Math.max(0, Math.min(segments, paidShares));

  return (
    <div role="img" aria-label={label} className={cn("flex gap-1", className)}>
      {Array.from({ length: total }, (_, index) => {
        const fill = Math.max(0, Math.min(1, paid - index));
        return (
          <div key={index} className="relative h-3.5 flex-1 overflow-hidden rounded-[6px] bg-sunken">
            <div
              className={cn(
                "absolute inset-y-0 left-0 origin-left rounded-[6px] transition-[width] duration-700 ease-out",
                tone === "patina" ? "bg-patina" : "bg-line-strong",
                reveal && fill > 0 && "animate-segment-fill",
              )}
              style={{ width: `${fill * 100}%`, animationDelay: reveal ? `${400 + index * 260}ms` : undefined }}
            />
          </div>
        );
      })}
    </div>
  );
}
