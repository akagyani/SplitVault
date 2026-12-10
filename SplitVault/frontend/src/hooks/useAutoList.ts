"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { toVaultError } from "@/lib/errors";
import { useSplitVault } from "./useSplitVault";

export interface AutoList<T> {
  /** `null` until the first load finishes. */
  items: T[] | null;
  /** True only for the very first load (later refreshes keep showing the old list). */
  loading: boolean;
  /** Friendly message from the latest failed refresh, if any. */
  error: string | null;
  reload: () => void;
}

const DEFAULT_POLL_MS = 12_000;

/**
 * Keeps a list fresh: loads on mount, after every successful action (`activityVersion`), when the
 * signed-in user changes, and on a slow poll while the tab is visible (so incoming transfers and
 * other people's pool contributions show up without a manual refresh).
 */
export function useAutoList<T>(fetcher: () => Promise<T[]>, pollMs: number = DEFAULT_POLL_MS): AutoList<T> {
  const { activityVersion, userAddress, authenticated } = useSplitVault();

  // The fetcher's identity changes whenever balances or busy state change; read it through a ref.
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  const [items, setItems] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [manual, setManual] = useState(0);
  const latest = useRef(0);

  // A different user means a different list: start from scratch.
  useEffect(() => {
    setItems(null);
    setError(null);
    setLoading(true);
  }, [userAddress]);

  useEffect(() => {
    if (!authenticated || !userAddress) return;
    let cancelled = false;

    const load = async () => {
      const ticket = ++latest.current;
      try {
        const next = await fetcherRef.current();
        if (cancelled || ticket !== latest.current) return;
        setItems(next);
        setError(null);
      } catch (failure) {
        if (cancelled || ticket !== latest.current) return;
        setError(toVaultError(failure).message);
      } finally {
        if (!cancelled && ticket === latest.current) setLoading(false);
      }
    };

    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, pollMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [authenticated, userAddress, activityVersion, manual, pollMs]);

  const reload = useCallback(() => setManual((value) => value + 1), []);
  return { items, loading, error, reload };
}
