"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { parseReceipts, serializeReceipts, type Receipt, type ReceiptKind } from "@/lib/receipts";
import { useSplitVault } from "./useSplitVault";

export interface ReceiptsApi {
  /** Receipts for actions taken on this device, newest first. */
  receipts: Receipt[];
  add: (receipt: Receipt) => void;
  /** Newest saved receipt for a pool / transfer / subscription whose `event` is one of `events`. */
  find: (kind: ReceiptKind, refId: string, events: readonly string[]) => Receipt | null;
  /** The receipt currently open in the receipt modal. */
  active: Receipt | null;
  open: (receipt: Receipt) => void;
  close: () => void;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
}

const ReceiptsContext = createContext<ReceiptsApi | null>(null);

export function useReceipts(): ReceiptsApi {
  const value = useContext(ReceiptsContext);
  if (!value) throw new Error("useReceipts must be used inside <ReceiptsProvider>.");
  return value;
}

const MAX_RECEIPTS = 100;
const storageKey = (address: string) => `splitvault:receipts:v1:${address.toLowerCase()}`;

function readStored(address: string): Receipt[] {
  try {
    return parseReceipts(window.localStorage.getItem(storageKey(address)));
  } catch {
    return [];
  }
}

function writeStored(address: string, receipts: readonly Receipt[]): void {
  try {
    window.localStorage.setItem(storageKey(address), serializeReceipts(receipts));
  } catch {
    // Storage blocked or full: receipts simply won't survive a reload.
  }
}

/**
 * Receipts for what the signed-in user did. In live mode they're kept in this browser (per
 * wallet) so the exact BaseScan transaction link survives a reload; simulated Demo Mode receipts
 * only live in memory because the demo state itself resets on reload.
 */
export function ReceiptsProvider({ children }: { children: ReactNode }) {
  const { userAddress, mode } = useSplitVault();
  const [store, setStore] = useState<{ owner: string | null; list: Receipt[] }>({ owner: null, list: [] });
  const [active, setActive] = useState<Receipt | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Switch lists when the signed-in user changes.
  useEffect(() => {
    setActive(null);
    setDrawerOpen(false);
    if (!userAddress) {
      setStore({ owner: null, list: [] });
      return;
    }
    setStore({ owner: userAddress, list: mode === "live" ? readStored(userAddress) : [] });
  }, [userAddress, mode]);

  useEffect(() => {
    if (mode === "live" && store.owner) writeStored(store.owner, store.list);
  }, [mode, store]);

  const receipts = useMemo(() => (store.owner === userAddress ? store.list : []), [store, userAddress]);

  const add = useCallback(
    (receipt: Receipt) => {
      if (!userAddress) return;
      setStore((previous) => {
        const base = previous.owner === userAddress ? previous.list : [];
        return { owner: userAddress, list: [receipt, ...base].slice(0, MAX_RECEIPTS) };
      });
    },
    [userAddress],
  );

  const find = useCallback(
    (kind: ReceiptKind, refId: string, events: readonly string[]) =>
      receipts.find((r) => r.kind === kind && r.refId === refId && events.includes(r.event)) ?? null,
    [receipts],
  );

  const open = useCallback((receipt: Receipt) => {
    setDrawerOpen(false);
    setActive(receipt);
  }, []);
  const close = useCallback(() => setActive(null), []);

  const value = useMemo<ReceiptsApi>(
    () => ({ receipts, add, find, active, open, close, drawerOpen, setDrawerOpen }),
    [receipts, add, find, active, open, close, drawerOpen],
  );
  return <ReceiptsContext.Provider value={value}>{children}</ReceiptsContext.Provider>;
}
