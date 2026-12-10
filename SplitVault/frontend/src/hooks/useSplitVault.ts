"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { VaultError, toVaultError } from "../lib/errors";
import type {
  ActionName,
  MandateView,
  PoolView,
  SplitVaultApi,
  TransferView,
  VaultBackend,
  VaultController,
} from "../lib/types";

export type {
  ActionName,
  CreateMandateInput,
  CreatePoolInput,
  GasMode,
  InitiateTransferInput,
  MandateView,
  PoolView,
  SplitVaultApi,
  TransferView,
  TxResult,
} from "../lib/types";
export { VaultError, isVaultError } from "../lib/errors";

/* -------------------------------------------------------------------------- */
/*                                   Context                                  */
/* -------------------------------------------------------------------------- */

export const SplitVaultContext = createContext<SplitVaultApi | null>(null);

/**
 * The one hook the UI needs: session (sign in / out, address, gas mode, notices), the user's
 * USDC balance, and typed async actions for group pools, reversible transfers and mandates.
 *
 * Works identically in live mode (Privy + Base Sepolia) and Demo Mode (simulated state, used when
 * the Privy app id or contract addresses are not configured yet). Actions throw a `VaultError`
 * whose `message` is always safe to show to the user.
 */
export function useSplitVault(): SplitVaultApi {
  const value = useContext(SplitVaultContext);
  if (!value) throw new Error("useSplitVault must be used inside <Web3Provider>.");
  return value;
}

/* -------------------------------------------------------------------------- */
/*                        Shared controller (live + demo)                     */
/* -------------------------------------------------------------------------- */

const BALANCE_POLL_MS = 20_000;

/**
 * Wraps a {@link VaultBackend} with React state: balance polling, "busy" tracking, friendly errors,
 * and an `activityVersion` that ticks after each successful write. Used by both the live and demo bridges.
 */
export function useVaultController(backend: VaultBackend | null): VaultController {
  const [usdcBalance, setUsdcBalance] = useState(0n);
  const [faucetAvailableAt, setFaucetAvailableAt] = useState<number | null>(null);
  const [busy, setBusy] = useState<ActionName | null>(null);
  const [activityVersion, setActivityVersion] = useState(0);

  const backendRef = useRef<VaultBackend | null>(backend);
  const inFlight = useRef(0);

  useEffect(() => {
    backendRef.current = backend;
  }, [backend]);

  const refreshBalance = useCallback(async () => {
    if (!backend) return;
    try {
      const [balance, availableAt] = await Promise.all([backend.getBalance(), backend.getFaucetAvailableAt()]);
      if (backendRef.current !== backend) return; // the user changed while we were fetching
      setUsdcBalance(balance);
      setFaucetAvailableAt(availableAt);
    } catch (error) {
      throw toVaultError(error);
    }
  }, [backend]);

  // Load the balance when the signed-in user changes, then keep it fresh (incoming transfers, etc.).
  useEffect(() => {
    if (!backend) {
      setUsdcBalance(0n);
      setFaucetAvailableAt(null);
      return;
    }
    const tick = () => {
      refreshBalance().catch(() => undefined); // background refresh: stay quiet on transient errors
    };
    tick();
    const timer = setInterval(tick, BALANCE_POLL_MS);
    return () => clearInterval(timer);
  }, [backend, refreshBalance]);

  const run = useCallback(
    async <T>(name: ActionName, action: (b: VaultBackend) => Promise<T>): Promise<T> => {
      if (!backend) throw new VaultError("Sign in to continue.", "not-signed-in");

      inFlight.current += 1;
      setBusy(name);
      try {
        const result = await action(backend);
        setActivityVersion((v) => v + 1);
        await refreshBalance().catch(() => undefined);
        return result;
      } catch (error) {
        const friendly = toVaultError(error);
        if (process.env.NODE_ENV !== "production") console.warn(`[SplitVault] ${name} failed:`, friendly.code, error);
        throw friendly;
      } finally {
        inFlight.current -= 1;
        if (inFlight.current === 0) setBusy(null);
      }
    },
    [backend, refreshBalance],
  );

  const read = useCallback(
    async <T>(fallback: T, load: (b: VaultBackend) => Promise<T>): Promise<T> => {
      if (!backend) return fallback;
      try {
        return await load(backend);
      } catch (error) {
        throw toVaultError(error);
      }
    },
    [backend],
  );

  return useMemo<VaultController>(
    () => ({
      usdcBalance,
      faucetAvailableAt,
      busy,
      activityVersion,
      refreshBalance,
      claimDemoFaucet: () => run("faucet", (b) => b.claimFaucet()),

      createPool: (input) => run("createPool", (b) => b.createPool(input)),
      contributeToPool: (poolId, amount) => run("contribute", (b) => b.contributeToPool(poolId, amount)),
      claimPoolRefund: (poolId) => run("claimRefund", (b) => b.claimPoolRefund(poolId)),
      cancelPool: (poolId) => run("cancelPool", (b) => b.cancelPool(poolId)),
      fetchPools: () => read<PoolView[]>([], (b) => b.fetchPools()),

      initiateReversibleTransfer: (input) => run("initiateTransfer", (b) => b.initiateTransfer(input)),
      cancelReversibleTransfer: (id) => run("cancelTransfer", (b) => b.cancelTransfer(id)),
      finalizeReversibleTransfer: (id) => run("finalizeTransfer", (b) => b.finalizeTransfer(id)),
      confirmTransferImmediate: (id) => run("confirmTransfer", (b) => b.confirmTransferNow(id)),
      fetchTransfers: () => read<TransferView[]>([], (b) => b.fetchTransfers()),

      createRecurringMandate: (input) => run("createMandate", (b) => b.createMandate(input)),
      executeMandateCharge: (id, amount) => run("chargeMandate", (b) => b.chargeMandate(id, amount)),
      simulateMerchantCharge: (id, amount) => run("simulateCharge", (b) => b.simulateMerchantCharge(id, amount)),
      revokeRecurringMandate: (id) => run("revokeMandate", (b) => b.revokeMandate(id)),
      fetchMandates: () => read<MandateView[]>([], (b) => b.fetchMandates()),
    }),
    [usdcBalance, faucetAvailableAt, busy, activityVersion, refreshBalance, run, read],
  );
}
