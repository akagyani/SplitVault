"use client";

import { useCallback, useState } from "react";

import { useToast } from "@/components/ui/Toaster";
import { toVaultError } from "@/lib/errors";
import type { Receipt } from "@/lib/receipts";
import type { TxResult } from "@/lib/types";
import { useReceipts } from "./useReceipts";
import { useSplitVault } from "./useSplitVault";

export interface TxRun<T> {
  /** Identifies which button shows the spinner. */
  key: string;
  /** Loading toast title, e.g. "Paying your share". */
  loading: string;
  /** Success toast title (or a function of the result). */
  success: string | ((result: TxResult<T>) => string);
  successDetail?: string | ((result: TxResult<T>) => string | undefined);
  /** Title of the error toast, e.g. "Couldn't pay your share". The reason is added underneath. */
  failure: string;
  /** Build the receipt to save; the success toast offers a "View receipt" button when present. */
  receipt?: (result: TxResult<T>) => Receipt | null;
  onSuccess?: (result: TxResult<T>) => void;
}

/**
 * Runs one write action with a consistent three-step toast: working, then done (with a receipt link)
 * or a plain-English reason it failed. Never throws, so callers can simply `await` it.
 */
export function useTxRunner() {
  const toast = useToast();
  const receipts = useReceipts();
  const { mode, busy } = useSplitVault();
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  const { add, open } = receipts;
  const { show, update } = toast;

  const run = useCallback(
    async <T>(action: () => Promise<TxResult<T>>, options: TxRun<T>): Promise<TxResult<T> | null> => {
      setPendingKey(options.key);
      const id = show({
        kind: "loading",
        title: `${options.loading}…`,
        description: mode === "demo" ? "Simulating this in Demo Mode." : "Confirming on Base Sepolia. This takes a few seconds.",
      });

      try {
        const result = await action();
        const receipt = options.receipt?.(result) ?? null;
        if (receipt) add(receipt);

        const detail =
          typeof options.successDetail === "function" ? options.successDetail(result) : options.successDetail;
        update(id, {
          kind: "success",
          title: typeof options.success === "function" ? options.success(result) : options.success,
          description: detail,
          action: receipt ? { label: "View receipt", onClick: () => open(receipt) } : undefined,
        });
        options.onSuccess?.(result);
        return result;
      } catch (error) {
        const friendly = toVaultError(error);
        if (friendly.code === "rejected") {
          update(id, { kind: "info", title: friendly.message });
        } else {
          update(id, { kind: "error", title: options.failure, description: friendly.message });
        }
        return null;
      } finally {
        setPendingKey(null);
      }
    },
    [add, open, show, update, mode],
  );

  return {
    run,
    /** Key of the action currently running from this runner. */
    pendingKey,
    /** True while any write is in flight anywhere in the app: disable every action button. */
    locked: pendingKey !== null || busy !== null,
  };
}
