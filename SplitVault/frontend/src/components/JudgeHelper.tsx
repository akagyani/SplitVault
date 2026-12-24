"use client";

import {
  Check,
  ChevronDown,
  ClipboardCheck,
  Copy,
  Droplets,
  ExternalLink,
  Repeat,
  Scale,
  Undo2,
  Users,
  Wallet,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Address } from "viem";

import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Overlay } from "@/components/ui/Overlay";
import { useToast } from "@/components/ui/Toaster";
import { useCopy } from "@/hooks/useCopy";
import { useDemoFaucet } from "@/hooks/useDemoFaucet";
import { useSplitVault } from "@/hooks/useSplitVault";
import { CONTRACTS, addressUrl, shortenAddress, tokenUrl } from "@/lib/contracts";
import { cn } from "@/lib/cn";
import { JUDGE_TEST_ADDRESS } from "@/lib/directory";
import { formatClock } from "@/lib/format";

export type DashboardTab = "pools" | "send" | "recurring";

const STORAGE_KEY = "splitvault.judge-helper";

/** Open by default so a first-time judge sees it; remembers a collapse on this device. */
function readOpen(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== "closed";
  } catch {
    return true;
  }
}

function saveOpen(open: boolean) {
  try {
    window.localStorage.setItem(STORAGE_KEY, open ? "open" : "closed");
  } catch {
    // Storage can be blocked (private windows); the helper still works for this visit.
  }
}

export interface JudgeHelperProps {
  /** The dashboard tab on screen, so the comparison drawer can point at it. */
  activeTab: DashboardTab;
  onGoToTab: (tab: DashboardTab) => void;
}

/**
 * A collapsible strip at the top of the dashboard for judges and testers: fund the wallet, copy a
 * ready-made second wallet to use as vendor, friend or merchant, and compare each tab with the
 * Web2 way of doing the same thing.
 */
export function JudgeHelper({ activeTab, onGoToTab }: JudgeHelperProps) {
  const { mode } = useSplitVault();
  const toast = useToast();
  const faucet = useDemoFaucet();
  const { copied, copy } = useCopy();

  const [open, setOpen] = useState(true);
  const [compareOpen, setCompareOpen] = useState(false);
  const headingId = useId();
  const panelId = useId();

  useEffect(() => {
    setOpen(readOpen());
  }, []);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    saveOpen(next);
  };

  const copyAddress = async () => {
    const ok = await copy(JUDGE_TEST_ADDRESS);
    if (ok) {
      toast.show({
        kind: "success",
        title: "Test wallet address copied",
        description: "Paste it as the vendor, friend or merchant.",
        duration: 3500,
      });
    } else {
      toast.show({
        kind: "error",
        title: "Couldn't copy the address",
        description: "Select the address on screen and copy it by hand.",
      });
    }
  };

  return (
    <section aria-labelledby={headingId} className="mb-6 overflow-hidden rounded-card border border-line bg-surface sm:mb-8">
      <h2 id={headingId} className="font-sans text-base tracking-normal">
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={panelId}
          className="flex w-full items-center gap-3 px-4 py-3.5 text-left hover:bg-canvas sm:px-5"
        >
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-sunken text-ink-soft">
            <ClipboardCheck aria-hidden className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Quick-start guide</span>
            <span className="block text-sm leading-snug font-normal text-ink-mute">
              Fund a wallet, grab a second address and see what each contract protects
            </span>
          </span>
          <ChevronDown aria-hidden className={cn("size-5 shrink-0 text-ink-mute transition-transform", open && "rotate-180")} />
        </button>
      </h2>

      <div id={panelId} hidden={!open} className="border-t border-line">
        <div className="grid divide-y divide-line md:grid-cols-3 md:divide-x md:divide-y-0">
          <Step icon={<Droplets aria-hidden className="size-[1.125rem]" />} title="Fund your wallet" description="Claim test USDC to explore the payment features. Network fees may apply in live testnet mode.">
            <Button
              loading={faucet.loading}
              disabled={faucet.locked || faucet.cooling}
              onClick={faucet.claim}
              variant={faucet.cooling ? "outline" : "primary"}
              icon={<Droplets aria-hidden className="size-4" />}
              className="w-full sm:w-auto"
            >
              {faucet.cooling ? `Next claim in ${formatClock(faucet.cooldown)}` : "Claim $100 Demo USDC"}
            </Button>
          </Step>

          <Step
            icon={<Wallet aria-hidden className="size-[1.125rem]" />}
            title="Use a second wallet"
            description="Paste this as the vendor, friend or merchant to see money move between two people."
          >
            <div className="flex flex-wrap items-center gap-2">
              <span
                title={JUDGE_TEST_ADDRESS}
                className="rounded-control bg-canvas px-3 py-2.5 text-sm font-medium tabular-nums select-all"
              >
                {shortenAddress(JUDGE_TEST_ADDRESS, 4)}
              </span>
              <Button
                variant="outline"
                onClick={copyAddress}
                icon={copied ? <Check aria-hidden className="size-4 text-patina" /> : <Copy aria-hidden className="size-4" />}
              >
                {copied ? "Copied" : "Copy address"}
              </Button>
              <span role="status" className="sr-only">
                {copied ? "Test wallet address copied" : ""}
              </span>
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-ink-mute">
              A shared test wallet: demo dollars only, never anything of real value.
              {mode === "live" ? (
                <> To charge a subscription from this demo, pick &ldquo;Use Demo Merchant&rdquo; as the payee instead.</>
              ) : null}
            </p>
          </Step>

          <Step
            icon={<Scale aria-hidden className="size-[1.125rem]" />}
            title="Web2 vs SplitVault Web3"
            description="See what each tab replaces and which smart contract protects it."
          >
            <Button
              variant="dark"
              onClick={() => setCompareOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={compareOpen}
              icon={<Scale aria-hidden className="size-4" />}
              className="w-full sm:w-auto"
            >
              Compare with Web2
            </Button>
          </Step>
        </div>
      </div>

      <ComparisonDrawer
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        activeTab={activeTab}
        onGoToTab={(tab) => {
          setCompareOpen(false);
          onGoToTab(tab);
        }}
      />
    </section>
  );
}

function Step({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col p-4 sm:p-5">
      <h3 className="flex items-center gap-2 font-sans text-[15px] font-semibold tracking-normal">
        <span className="text-ink-mute">{icon}</span>
        {title}
      </h3>
      <p className="mt-1.5 mb-4 text-sm leading-relaxed text-ink-soft">{description}</p>
      <div className="mt-auto">{children}</div>
    </div>
  );
}

/* ------------------------------ Web2 vs Web3 drawer ------------------------------ */

type ContractKey = "groupPool" | "reversibleTransfer" | "recurringAllowance";

interface Comparison {
  id: DashboardTab;
  tab: string;
  icon: ReactNode;
  tile: string;
  contract: ContractKey;
  contractName: string;
  web2: string;
  web3: string;
  rule: string;
}

const COMPARISONS: readonly Comparison[] = [
  {
    id: "pools",
    tab: "Group pools",
    icon: <Users aria-hidden className="size-5" />,
    tile: "bg-patina-tint text-patina-strong",
    contract: "groupPool",
    contractName: "GroupPoolEscrow",
    web2: "One person collects everyone's money by UPI or card and pays the vendor later. They can spend it, forget, or vanish, and refunds depend on trust.",
    web3: "Shares are held by the contract, not by a person. The vendor is paid automatically the moment the target is met. If the deadline passes or the pool is cancelled, every contributor can claim a refund.",
    rule: "Nothing is paid out until the full target is reached.",
  },
  {
    id: "send",
    tab: "Mistake-proof send",
    icon: <Undo2 aria-hidden className="size-5" />,
    tile: "bg-marigold-tint text-marigold-ink",
    contract: "reversibleTransfer",
    contractName: "ReversibleTransfer",
    web2: "A bank or UPI transfer is final the second you press send. A wrong recipient or an extra zero means raising a dispute and waiting.",
    web3: "The money waits in the contract for an undo window you choose. Only you can cancel during it. Once it ends the payout can be finalized, and you can release it early after you've checked.",
    rule: "Only the sender can cancel, and only before the window closes.",
  },
  {
    id: "recurring",
    tab: "Recurring & subscriptions",
    icon: <Repeat aria-hidden className="size-5" />,
    tile: "bg-signal-tint text-signal-strong",
    contract: "recurringAllowance",
    contractName: "RecurringAllowance",
    web2: "Autopay and card-on-file let a merchant keep charging until you find the cancel button, if the merchant offers one.",
    web3: "You approve a cap per billing cycle. The merchant can charge up to it once per cycle, and your money stays in your wallet until then. The Kill Switch ends it instantly, with no merchant involved.",
    rule: "Never more than the cap, never twice in one cycle, never after you revoke.",
  },
];

function ComparisonDrawer({
  open,
  onClose,
  activeTab,
  onGoToTab,
}: {
  open: boolean;
  onClose: () => void;
  activeTab: DashboardTab;
  onGoToTab: (tab: DashboardTab) => void;
}) {
  const { mode } = useSplitVault();

  return (
    <Overlay
      open={open}
      onClose={onClose}
      variant="drawer"
      title="Web2 vs SplitVault Web3"
      description="Each tab is protected by its own smart contract. Here is what it replaces in everyday payment apps."
      footer={
        <p className="text-sm leading-relaxed text-ink-soft">
          {mode === "demo"
            ? "Demo Mode simulates the exact rules each contract enforces. Deployed contracts link to BaseScan here."
            : "Every payment here is a real Base Sepolia transaction. Open any contract on BaseScan to read its code and history."}
        </p>
      }
    >
      <ComparisonList activeTab={activeTab} onGoToTab={onGoToTab} demo={mode === "demo"} />
    </Overlay>
  );
}

function ComparisonList({
  activeTab,
  onGoToTab,
  demo,
}: {
  activeTab: DashboardTab;
  onGoToTab: (tab: DashboardTab) => void;
  demo: boolean;
}) {
  const activeRef = useRef<HTMLLIElement>(null);

  // The drawer only mounts while open, so this runs each time it opens: bring the tab in view.
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, []);

  return (
    <ul className="-mx-5 divide-y divide-line sm:-mx-6">
      {COMPARISONS.map((item) => {
        const active = item.id === activeTab;
        return (
          <li
            key={item.id}
            ref={active ? activeRef : undefined}
            className={cn("px-5 py-5 sm:px-6", active && "bg-patina-tint/50")}
          >
            <div className="flex items-center gap-3">
              <span className={cn("grid size-10 shrink-0 place-items-center rounded-xl", item.tile)}>{item.icon}</span>
              <h3 className="min-w-0 flex-1 font-sans text-base font-semibold tracking-normal">{item.tab}</h3>
              {active ? (
                <Badge tone="success">You&apos;re here</Badge>
              ) : (
                <Button variant="outline" size="sm" onClick={() => onGoToTab(item.id)}>
                  Open tab
                </Button>
              )}
            </div>

            <div className="mt-4 space-y-3.5">
              <Point label="Web2 today" tone="neutral">
                {item.web2}
              </Point>
              <Point label="With SplitVault" tone="success">
                {item.web3}
              </Point>
              <Point label="Protected by" tone="solid">
                <ContractLink name={item.contractName} address={CONTRACTS?.[item.contract]} demo={demo} />
                <span className="mt-1 block">{item.rule}</span>
              </Point>
            </div>
          </li>
        );
      })}

      <li className="px-5 py-5 sm:px-6">
        <h3 className="font-sans text-base font-semibold tracking-normal">The money itself</h3>
        <div className="mt-3">
          <Point label="Test dollars" tone="neutral">
            <ContractLink name="DemoUSDC" address={CONTRACTS?.usdc} demo={demo} token />
            <span className="mt-1 block">A free test token with 6 decimals, like real USDC. It has no value and only exists on testnets.</span>
          </Point>
        </div>
      </li>
    </ul>
  );
}

function Point({ label, tone, children }: { label: string; tone: BadgeTone; children: ReactNode }) {
  return (
    <div>
      <Badge tone={tone}>{label}</Badge>
      <div className="mt-1.5 text-[15px] leading-relaxed text-ink-soft">{children}</div>
    </div>
  );
}

function ContractLink({
  name,
  address,
  demo,
  token = false,
}: {
  name: string;
  address: Address | undefined;
  demo: boolean;
  token?: boolean;
}) {
  if (!address || demo) {
    return (
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <strong className="font-semibold text-ink">{name}</strong>
        <Badge tone="pending">Simulated in Demo Mode</Badge>
      </span>
    );
  }
  return (
    <a
      href={token ? tokenUrl(address) : addressUrl(address)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-patina-strong underline decoration-patina/40 underline-offset-4 hover:decoration-patina"
    >
      <span className="text-ink">{name}</span>
      <span className="font-medium tabular-nums">{shortenAddress(address, 4)}</span>
      <ExternalLink aria-hidden className="size-3.5" />
      <span className="sr-only">(opens BaseScan in a new tab)</span>
    </a>
  );
}
