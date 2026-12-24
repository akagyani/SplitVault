"use client";

import { FlaskConical, LoaderCircle, Mail, Power, Undo2, Users } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/Button";
import { SplitBar } from "@/components/ui/SplitBar";
import { useSplitVault } from "@/hooks/useSplitVault";
import { formatClock } from "@/lib/format";

const POWERS: ReadonlyArray<{ icon: ReactNode; tile: string; title: string; body: string }> = [
  {
    icon: <Users aria-hidden className="size-5" />,
    tile: "bg-patina-tint text-patina-strong",
    title: "All-or-Nothing Group Pools",
    body: "Contribute toward a shared target. The vendor receives the payment when the pool is funded. If it expires first, contributors can claim a refund.",
  },
  {
    icon: <Undo2 aria-hidden className="size-5" />,
    tile: "bg-marigold-tint text-marigold-ink",
    title: "Reversible transfers",
    body: "Cancel a pending transfer during its undo window, or release it early. After the window closes, the transfer can be finalized.",
  },
  {
    icon: <Power aria-hidden className="size-5" />,
    tile: "bg-signal-tint text-signal-strong",
    title: "Recurring spending caps",
    body: "Approve a limit per billing period. Revoke the mandate to prevent future charges after the revocation is confirmed.",
  },
];

/** What a signed-out visitor sees: the promise, one way in, and the three things that make this different. */
export function LandingHero() {
  const { ready, login, mode } = useSplitVault();
  const demo = mode === "demo";

  return (
    <>
      <section className="mx-auto grid max-w-6xl gap-14 px-4 pt-10 pb-14 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:items-center lg:gap-12 lg:pt-20 lg:pb-20">
        <div>
          <h1 className="max-w-[20ch] text-[2.375rem] leading-[1.04] font-semibold sm:text-5xl lg:text-[3.5rem]">
            Split expenses. Stay in control.
          </h1>
          <p className="mt-5 max-w-lg text-lg leading-relaxed text-ink-soft">
            Pool money for a shared payment, send with a cancellation window, and set a recurring spending cap.
          </p>
          <div className="mt-8 flex flex-col items-start gap-3">
            <Button
              size="lg"
              onClick={login}
              disabled={!ready}
              icon={
                !ready ? <LoaderCircle aria-hidden className="size-5 animate-spin" />
                  : demo ? <FlaskConical aria-hidden className="size-5" /> : <Mail aria-hidden className="size-5" />
              }
              className="w-full sm:w-auto"
            >
              {demo ? "Try the interactive demo" : "Sign in with email or Google"}
            </Button>
            <p className="max-w-md text-[15px] leading-relaxed text-ink-soft">
              {demo
                ? "No sign-up required. Try simulated payments without connecting a wallet or sending a real transaction."
                : "An embedded wallet is created for you. This is a testnet experience; network fees may apply if gas sponsorship is unavailable."}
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
        {demo
          ? "You are in a local simulation. Demo balances and payments do not touch the blockchain."
          : "Live mode uses Base Sepolia, a test network. Do not use real funds."}
      </p>
    </>
  );
}

/** A static, explicitly illustrative preview; no actual payment or running countdown. */
function HeroPreview() {
  const left = 522;

  return (
    <figure className="mx-auto w-full max-w-md lg:mr-0 lg:max-w-none lg:pl-6">
      <figcaption className="mb-3 text-sm font-medium text-ink-mute">Example preview · not an actual transaction</figcaption>
      <div aria-hidden className="relative pb-40 lg:pb-36">
        <div className="rounded-card border border-line bg-surface p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-display text-xl font-semibold">Goa Airbnb Split</p>
              <p className="mt-0.5 text-sm text-ink-mute">Pays Seaside Villas when it hits $200</p>
            </div>
            <span className="rounded-full bg-patina-tint px-2.5 py-1 text-xs font-semibold text-patina-strong">Open</span>
          </div>
          <p className="mt-6 font-display text-[2.25rem] leading-none font-semibold tabular-nums sm:text-[2.5rem]">
            $150<span className="text-2xl text-ink-mute">.00</span>
            <span className="ml-2 text-base font-medium text-ink-mute">of $200.00 USDC</span>
          </p>
          <SplitBar shares={4} paidShares={3} label="3 of 4 shares paid" className="mt-5" />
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
    </figure>
  );
}
