"use client";

import { Check, Coins, Copy, Droplets, LogOut } from "lucide-react";
import { useId } from "react";

import { Button } from "@/components/ui/Button";
import { Logo } from "@/components/ui/Logo";
import { useToast } from "@/components/ui/Toaster";
import { useCopy } from "@/hooks/useCopy";
import { useDemoFaucet } from "@/hooks/useDemoFaucet";
import { useSplitVault } from "@/hooks/useSplitVault";
import { formatUSDC, shortenAddress } from "@/lib/contracts";
import { formatClock } from "@/lib/format";

/** Logo and network status always; balance, faucet and account controls once signed in. */
export function Navbar() {
  const { authenticated, mode } = useSplitVault();

  return (
    <header className="relative z-30 border-b border-line bg-surface/90 backdrop-blur sm:sticky sm:top-0">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-3 sm:px-6">
        <div className="order-1 mr-auto flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <Logo />
          <NetworkPill demo={mode === "demo"} />
        </div>
        {authenticated ? (
          <>
            <AccountControls />
            <MoneyControls />
          </>
        ) : null}
      </div>
    </header>
  );
}

function NetworkPill({ demo }: { demo: boolean }) {
  return (
    <span
      title={demo ? "Local simulation, not connected to a blockchain" : "Base Sepolia Testnet"}
      className="inline-flex items-center gap-2 rounded-full border border-line bg-canvas px-2.5 py-1.5 text-xs font-medium text-ink-soft"
    >
      <span aria-hidden className="size-2 rounded-full bg-patina" />
      <span className="sm:hidden">{demo ? "Demo mode" : "Testnet"}</span>
      <span className="hidden sm:inline">{demo ? "Local demo" : "Base Sepolia Testnet"}</span>
    </span>
  );
}

/* ------------------------------ Balance + faucet ------------------------------ */

function MoneyControls() {
  const { usdcBalance, balanceStatus, balanceRefreshing, refreshBalance, userAddress } = useSplitVault();
  const { claim: getFunds, loading, locked, cooling, cooldown } = useDemoFaucet();

  return (
    <div className="order-3 flex w-full flex-wrap items-center gap-2 sm:justify-end xl:order-2 xl:w-auto">
      <div
        className="inline-flex min-h-10 max-w-full min-w-0 items-center gap-2 rounded-full bg-sunken px-3 text-sm font-semibold tabular-nums sm:min-h-11 sm:px-4 sm:text-[15px]"
        role="status"
      >
        <Coins aria-hidden className="size-4 shrink-0 text-patina" />
        <span className="min-w-0 break-all">
          {balanceStatus === "ready"
            ? `${formatUSDC(usdcBalance)} USDC`
            : balanceStatus === "stale"
              ? `Last known: ${formatUSDC(usdcBalance)} USDC`
              : balanceStatus === "loading" ? "Loading balance…" : "Balance unavailable"}
        </span>
      </div>
      <Button
        variant="outline"
        loading={balanceRefreshing}
        disabled={!userAddress}
        onClick={() => void refreshBalance().catch(() => undefined)}
        aria-label="Refresh wallet balance"
        className="h-10 px-3 text-sm sm:h-11"
      >
        Refresh
      </Button>
      <Button
        variant={cooling ? "outline" : "primary"}
        loading={loading}
        disabled={locked || cooling}
        onClick={getFunds}
        icon={<Droplets aria-hidden className="size-4" />}
        className="h-10 min-w-36 flex-1 px-3 text-sm sm:h-11 sm:flex-none sm:px-4 sm:text-[15px]"
      >
        <span className="truncate">{cooling ? `Next top-up in ${formatClock(cooldown)}` : "Get $100 Demo Funds"}</span>
      </Button>
    </div>
  );
}

/* --------------------------------- Profile ---------------------------------- */

function AccountControls() {
  const { displayName, userAddress, logout, mode } = useSplitVault();
  const toast = useToast();
  const { copied, copy } = useCopy();
  const tipId = useId();

  const label = mode === "demo" ? "Demo account" : displayName ?? "Your account";
  const initial = label.trim().charAt(0).toUpperCase() || "S";

  const signOut = async () => {
    await logout();
    toast.show({ kind: "info", title: "Signed out", description: mode === "demo" ? "Return to the demo whenever you like." : "Sign back in any time to see your balance and saved receipts." });
  };

  return (
    <div className="order-2 flex items-center gap-2 xl:order-3">
      <div className="group relative">
        <button
          type="button"
          onClick={() => {
            if (userAddress) void copy(userAddress);
          }}
          aria-describedby={tipId}
          disabled={!userAddress}
          className="inline-flex h-11 items-center gap-2.5 rounded-full border border-line-strong bg-surface py-1 pr-1 pl-1 hover:bg-sunken disabled:opacity-50 sm:pr-4"
        >
          <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full bg-patina-tint text-sm font-bold text-patina-strong">
            {initial}
          </span>
          <span className="hidden max-w-44 truncate text-sm font-medium sm:inline">{label}</span>
          <span className="sr-only sm:hidden">{label}</span>
          <span className="sr-only">, copy wallet address</span>
          {copied ? (
            <Check aria-hidden className="hidden size-4 text-patina sm:block" />
          ) : (
            <Copy aria-hidden className="hidden size-4 text-ink-mute sm:block" />
          )}
        </button>
        <span
          id={tipId}
          role="tooltip"
          className="pointer-events-none invisible absolute top-full right-0 z-40 mt-2 rounded-xl bg-ink px-3 py-2 text-xs leading-snug whitespace-nowrap text-white opacity-0 shadow-toast transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100"
        >
          {copied ? (
            "Wallet address copied"
          ) : userAddress ? (
            <>
              <span className="block font-semibold">Click to copy wallet address</span>
              <span className="block text-white/70 tabular-nums">{shortenAddress(userAddress, 6)}</span>
            </>
          ) : "Wallet is getting ready"}
        </span>
      </div>
      <Button variant="outline" onClick={signOut} aria-label="Sign out" icon={<LogOut aria-hidden className="size-4" />} className="px-3 sm:px-4">
        <span className="hidden sm:inline">Sign out</span>
      </Button>
    </div>
  );
}
