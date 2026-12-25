"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { toVaultError } from "@/lib/errors";
import { useSplitVault } from "./useSplitVault";

export interface AutoList<T> {
  /** `null` until the first successful load for this account. */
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
  const { activityVersion, userAddress, authenticated, mode } = useSplitVault();
  const scope = authenticated && userAddress ? `${mode}:${userAddress.toLowerCase()}` : null;

  // The fetcher's identity changes whenever balances or busy state change; read it through a ref.
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  const [state, setState] = useState<{ scope: string; items: T[] | null; error: string | null } | null>(null);
  const [manual, setManual] = useState(0);

  useEffect(() => {
    if (!scope) {
      setState(null);
      return;
    }
    let cancelled = false;
    let running = false;

    const load = async () => {
      if (running) return;
      running = true;
      try {
        const next = await fetcherRef.current();
        if (!cancelled) setState({ scope, items: next, error: null });
      } catch (failure) {
        if (!cancelled) {
          setState((previous) => ({
            scope,
            items: previous?.scope === scope ? previous.items : null,
            error: toVaultError(failure).message,
          }));
        }
      } finally {
        running = false;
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
  }, [scope, activityVersion, manual, pollMs]);

  const reload = useCallback(() => setManual((value) => value + 1), []);
  const current = state?.scope === scope ? state : null;
  return { items: current?.items ?? null, loading: scope !== null && !current, error: current?.error ?? null, reload };
}
