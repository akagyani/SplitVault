"use client";

import { LoaderCircle, Mail, Power, Undo2, Users } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { SplitBar } from "@/components/ui/SplitBar";
import { useSplitVault } from "@/hooks/useSplitVault";
import { formatClock } from "@/lib/format";

const POWERS: ReadonlyArray<{ icon: ReactNode; tile: string; title: string; body: string }> = [
  {
    icon: <Users aria-hidden className="size-5" />,
    tile: "bg-patina-tint text-patina-strong",
    title: "All-or-Nothing Group Pools",
    body: "Everyone chips in toward one target. The vendor is paid the moment it's reached. If it isn't reached by the deadline, every dollar goes back.",
  },
  {
    icon: <Undo2 aria-hidden className="size-5" />,
    tile: "bg-marigold-tint text-marigold-ink",
    title: "10-Minute Undo Safety Net",
    body: "Sent it to the wrong person? Undo any payment while the timer runs. The money only reaches them when the clock hits zero.",
  },
  {
    icon: <Power aria-hidden className="size-5" />,
    tile: "bg-signal-tint text-signal-strong",
    title: "1-Click Subscription Kill-Switch",
    body: "Approve a spending cap, never a blank check. Revoke it whenever you like and future charges stop instantly.",
  },
];

/** What a signed-out visitor sees: the promise, one way in, and the three things that make this different. */
export function LandingHero() {
  const { ready, login } = useSplitVault();

  return (
    <>
      <section className="mx-auto grid max-w-6xl gap-14 px-4 pt-10 pb-14 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:items-center lg:gap-12 lg:pt-20 lg:pb-20">
        <div>
          <h1 className="max-w-[22ch] text-[2.375rem] leading-[1.04] font-semibold sm:max-w-[24ch] sm:text-5xl lg:max-w-none lg:text-[3.25rem]">
            Group splits, recurring dues, and mistake-proof payments — powered by programmable onchain escrow, simple as UPI.
          </h1>
          <div className="mt-8 flex flex-col items-start gap-3">
            <Button
              size="lg"
              onClick={login}
              disabled={!ready}
              icon={
                ready ? <Mail aria-hidden className="size-5" /> : <LoaderCircle aria-hidden className="size-5 animate-spin" />
              }
              className="w-full sm:w-auto"
            >
              Continue with Email or Google
            </Button>
            <p className="max-w-md text-[15px] leading-relaxed text-ink-soft">
              No wallet, no seed phrase, no network fees to think about. You&apos;ll get free demo dollars to try everything.
            </p>
          </div>
        </div>
        <HeroPreview />
      </section>

      <section aria-label="What makes SplitVault different" className="border-t border-line bg-surface">
        <ul className="mx-auto grid max-w-6xl px-4 sm:px-6 md:grid-cols-3">
          {POWERS.map((power) => (
            <li key={power.title} className="flex flex-col gap-3 border-b border-line py-8 last:border-b-0 md:border-b-0 md:border-l md:px-8 md:py-12 md:first:border-l-0 md:first:pl-0 md:last:pr-0">
              <span className={`grid size-11 place-items-center rounded-2xl ${power.tile}`}>{power.icon}</span>
              <h2 className="text-xl leading-snug font-semibold">{power.title}</h2>
              <p className="text-[15px] leading-relaxed text-ink-soft">{power.body}</p>
            </li>
          ))}
        </ul>
      </section>

      <p className="mx-auto max-w-6xl px-4 py-8 text-sm text-ink-mute sm:px-6">
        SplitVault runs on the Base Sepolia test network. Demo dollars have no real-world value.
      </p>
    </>
  );
}

/**
 * A live picture of two of the promises, built from the real components: a pool three-quarters
 * funded (its segments fill in once on load) and an undo clock that actually counts down.
 */
function HeroPreview() {
  const [left, setLeft] = useState(522);

  useEffect(() => {
    const timer = setInterval(() => setLeft((value) => (value <= 1 ? 600 : value - 1)), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div aria-hidden className="relative mx-auto w-full max-w-md pb-40 lg:mr-0 lg:max-w-none lg:pb-36 lg:pl-6">
      <div className="rounded-card border border-line bg-surface p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-display text-xl font-semibold">Goa Airbnb Split</p>
            <p className="mt-0.5 text-sm text-ink-mute">Pays Seaside Villas when it hits $200</p>
          </div>
          <span className="rounded-full bg-patina-tint px-2.5 py-1 text-xs font-semibold text-patina-strong">Open</span>
        </div>
        <p className="mt-6 font-display text-[2.5rem] leading-none font-semibold tabular-nums">
          $150<span className="text-2xl text-ink-mute">.00</span>
          <span className="ml-2 text-base font-medium text-ink-mute">of $200.00 USDC</span>
        </p>
        <SplitBar shares={4} paidShares={3} reveal label="3 of 4 shares paid" className="mt-5" />
        <div className="mt-3 flex justify-between text-sm text-ink-soft">
          <span className="font-medium">3 of 4 paid</span>
          <span>2d 4h left</span>
        </div>
      </div>

      <div className="absolute right-0 bottom-0 w-[82%] rounded-card bg-ink p-5 text-white shadow-sheet sm:w-[70%] lg:right-0 lg:w-[62%]">
        <p className="text-sm text-white/70">You sent $25.00 to Bob</p>
        <p className="mt-2 font-display text-5xl leading-none font-semibold tabular-nums">{formatClock(left)}</p>
        <p className="mt-2 text-sm font-medium text-marigold">left to undo</p>
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/15">
          <div className="h-full rounded-full bg-marigold" style={{ width: `${((600 - left) / 600) * 100}%` }} />
        </div>
      </div>
    </div>
  );
}
