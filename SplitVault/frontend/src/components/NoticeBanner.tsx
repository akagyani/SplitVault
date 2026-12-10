"use client";

import { FastForward, FlaskConical, Info } from "lucide-react";

import { useToast } from "@/components/ui/Toaster";
import { useSplitVault } from "@/hooks/useSplitVault";

const SKIPS: ReadonlyArray<{ label: string; seconds: number; spoken: string }> = [
  { label: "2 min", seconds: 120, spoken: "2 minutes" },
  { label: "10 min", seconds: 600, spoken: "10 minutes" },
  { label: "1 hour", seconds: 3600, spoken: "1 hour" },
  { label: "1 day", seconds: 86_400, spoken: "1 day" },
];

/**
 * A slim strip under the nav. Demo Mode: says everything is simulated and lets a judge skip the
 * clock forward to see undo windows close, pools expire and billing cycles roll over.
 * Live mode: only appears when something needs attention (gas sponsorship isn't set up).
 */
export function NoticeBanner() {
  const { authenticated, mode, notice, demoFastForward } = useSplitVault();
  const toast = useToast();

  if (!authenticated || !notice) return null;

  if (mode === "demo" && demoFastForward) {
    return (
      <div className="border-b border-marigold/50 bg-marigold-tint text-marigold-ink">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 text-sm sm:px-6">
          <p className="flex items-center gap-2 font-medium">
            <FlaskConical aria-hidden className="size-4 shrink-0" />
            Demo Mode: payments are simulated and nothing touches a network.
          </p>
          <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto" role="group" aria-label="Skip the demo clock ahead">
            <span className="mr-1 inline-flex items-center gap-1.5 font-medium">
              <FastForward aria-hidden className="size-4" />
              Skip ahead
            </span>
            {SKIPS.map((skip) => (
              <button
                key={skip.label}
                type="button"
                onClick={() => {
                  demoFastForward(skip.seconds);
                  toast.show({
                    kind: "info",
                    title: `Skipped ahead ${skip.spoken}`,
                    description: "Timers, deadlines and billing cycles moved with the clock.",
                    duration: 3500,
                  });
                }}
                className="rounded-full bg-white/70 px-3 py-1.5 text-xs leading-none font-semibold text-marigold-ink hover:bg-white"
              >
                {skip.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="border-b border-marigold/50 bg-marigold-tint text-marigold-ink">
      <p className="mx-auto flex max-w-6xl items-start gap-2 px-4 py-2.5 text-sm font-medium sm:px-6">
        <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
        {notice}
      </p>
    </div>
  );
}
