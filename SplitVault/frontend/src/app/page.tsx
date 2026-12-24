"use client";

import { Receipt, Repeat, Undo2, Users } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { GroupPoolsTab } from "@/components/GroupPoolsTab";
import { JudgeHelper, type DashboardTab } from "@/components/JudgeHelper";
import { LandingHero } from "@/components/LandingHero";
import { Navbar } from "@/components/Navbar";
import { NoticeBanner } from "@/components/NoticeBanner";
import { ReceiptModal } from "@/components/ReceiptModal";
import { ReceiptsDrawer } from "@/components/ReceiptsDrawer";
import { RecurringTab } from "@/components/RecurringTab";
import { ReversibleSendTab } from "@/components/ReversibleSendTab";
import { Skeleton } from "@/components/ui/EmptyState";
import { useReceipts } from "@/hooks/useReceipts";
import { useSplitVault } from "@/hooks/useSplitVault";
import { cn } from "@/lib/cn";

type TabId = DashboardTab;

const TABS: ReadonlyArray<{ id: TabId; icon: ReactNode; full: string; short: string }> = [
  { id: "pools", icon: <Users aria-hidden className="size-5" />, full: "Group pools", short: "Pools" },
  { id: "send", icon: <Undo2 aria-hidden className="size-5" />, full: "Reversible send", short: "Send" },
  { id: "recurring", icon: <Repeat aria-hidden className="size-5" />, full: "Recurring payments", short: "Recurring" },
];

export default function Home() {
  return (
    <div data-vault-content className="min-h-dvh">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-control focus:bg-ink focus:px-4 focus:py-2 focus:text-white"
      >
        Skip to content
      </a>
      <Navbar />
      <NoticeBanner />
      <main id="main" tabIndex={-1}>
        <Screen />
      </main>
      <ReceiptModal />
      <ReceiptsDrawer />
    </div>
  );
}

/** Splash while auth starts, landing when signed out, dashboard when signed in. */
function Screen() {
  const { ready, authenticated, settingUp } = useSplitVault();

  if (!ready) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6" aria-busy="true" aria-label="Loading SplitVault">
        <Skeleton className="h-12 w-3/4 max-w-xl" />
        <Skeleton className="mt-4 h-12 w-1/2 max-w-md" />
        <Skeleton className="mt-10 h-14 w-72" />
      </div>
    );
  }
  if (!authenticated) return <LandingHero />;
  if (settingUp) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6" role="status">
        <h1 className="text-2xl font-semibold">Setting up your account</h1>
        <p className="mt-2 text-[15px] text-ink-soft">Creating your wallet. This only happens once and takes a few seconds.</p>
        <div className="mt-8 grid gap-4 md:grid-cols-2" aria-hidden>
          <Skeleton className="h-56" />
          <Skeleton className="h-56" />
        </div>
      </div>
    );
  }
  return <Dashboard />;
}

function Dashboard() {
  const [tab, setTab] = useState<TabId>("pools");
  const { receipts, setDrawerOpen } = useReceipts();
  const baseId = useId();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const forward = event.key === "ArrowRight";
    const back = event.key === "ArrowLeft";
    const first = event.key === "Home";
    const last = event.key === "End";
    if (!forward && !back && !first && !last) return;
    event.preventDefault();
    const nextIndex = first ? 0 : last ? TABS.length - 1 : (index + (forward ? 1 : -1) + TABS.length) % TABS.length;
    const next = TABS[nextIndex];
    if (!next) return;
    setTab(next.id);
    tabRefs.current[nextIndex]?.focus();
  };

  return (
    <div className="mx-auto max-w-6xl px-4 pt-6 pb-[calc(7rem_+_env(safe-area-inset-bottom))] sm:px-6 sm:pt-8 lg:pb-16">
      <JudgeHelper activeTab={tab} onGoToTab={setTab} />

      {/* One element, two layouts: a fixed bottom bar on compact screens, inline pills on wider screens. */}
      <nav
        aria-label="Sections"
        className={cn(
          "fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)]",
          "lg:static lg:mb-8 lg:flex lg:items-center lg:justify-between lg:gap-4 lg:border-0 lg:bg-transparent lg:pb-0",
        )}
      >
        <div role="tablist" aria-label="SplitVault sections" aria-orientation="horizontal" className="col-span-3 grid grid-cols-3 lg:flex lg:gap-1 lg:rounded-full lg:border lg:border-line lg:bg-surface lg:p-1">
          {TABS.map((item, index) => {
            const selected = item.id === tab;
            return (
              <button
                key={item.id}
                ref={(element) => {
                  tabRefs.current[index] = element;
                }}
                type="button"
                role="tab"
                id={`${baseId}-tab-${item.id}`}
                aria-selected={selected}
                aria-controls={`${baseId}-panel-${item.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setTab(item.id)}
                onKeyDown={(event) => onKeyDown(event, index)}
                className={cn(
                  "flex flex-col items-center justify-center gap-1 px-2 py-2.5 text-xs font-semibold transition-colors",
                  "lg:h-11 lg:flex-row lg:gap-2 lg:rounded-full lg:px-5 lg:text-[15px]",
                  selected ? "text-patina-strong lg:bg-ink lg:text-white" : "text-ink-mute hover:text-ink lg:hover:bg-sunken",
                )}
              >
                {item.icon}
                <span className="lg:hidden">{item.short}</span>
                <span className="hidden lg:inline">{item.full}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={receipts.length ? `Receipts, ${receipts.length} saved` : "Receipts"}
          onClick={() => setDrawerOpen(true)}
          className="flex flex-col items-center justify-center gap-1 px-2 py-2.5 text-xs font-semibold text-ink-mute hover:text-ink lg:h-11 lg:flex-row lg:gap-2 lg:rounded-full lg:border lg:border-line-strong lg:bg-surface lg:px-5 lg:text-[15px] lg:text-ink lg:hover:bg-sunken"
        >
          <span className="relative">
            <Receipt aria-hidden className="size-5" />
            {receipts.length > 0 ? (
              <span aria-hidden className="absolute -top-1.5 -right-2 grid min-w-4 place-items-center rounded-full bg-patina px-1 text-[10px] leading-4 font-bold text-white lg:hidden">
                {receipts.length}
              </span>
            ) : null}
          </span>
          <span>Receipts</span>
          {receipts.length > 0 ? (
            <span className="hidden min-w-6 place-items-center rounded-full bg-patina px-1.5 text-xs leading-6 font-bold text-white lg:grid">
              {receipts.length}
              <span className="sr-only"> saved</span>
            </span>
          ) : null}
        </button>
      </nav>

      {TABS.map((item) => (
        <div
          key={item.id}
          role="tabpanel"
          id={`${baseId}-panel-${item.id}`}
          aria-labelledby={`${baseId}-tab-${item.id}`}
          hidden={tab !== item.id}
          tabIndex={tab === item.id ? 0 : -1}
        >
          {tab === item.id
            ? item.id === "pools" ? <GroupPoolsTab /> : item.id === "send" ? <ReversibleSendTab /> : <RecurringTab />
            : null}
        </div>
      ))}
    </div>
  );
}
