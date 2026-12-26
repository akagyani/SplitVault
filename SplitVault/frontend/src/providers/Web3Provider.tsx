"use client";

import dynamic from "next/dynamic";
import { useCallback, useMemo, useState, type ReactNode } from "react";

import { SplitVaultContext, useVaultController } from "../hooks/useSplitVault";
import { CONTRACTS, MISSING_CONFIG, PRIVY_APP_ID } from "../lib/contracts";
import { DemoEngine } from "../lib/demoEngine";
import { isDemoOnly } from "../lib/demoMode";
import type { SplitVaultApi, VaultSession } from "../lib/types";

/**
 * Mount once, high in the tree. It picks a mode at startup:
 *
 * - **Live**: Privy auth (email + Google, embedded wallet) and a configured smart wallet on Base
 *   Sepolia, backed by the deployed contracts. Loaded lazily and not mounted in Demo Mode.
 * - **Demo**: explicitly forced in a demo-only build, or when the live configuration is incomplete. Same hook API,
 *   simulated state, so the UI can be previewed before any keys are pasted.
 */
const LiveWeb3Provider = dynamic(() => import("./LiveWeb3Provider").then((module) => module.LiveWeb3Provider));

export function Web3Provider({ children }: { children: ReactNode }) {
  if (isDemoOnly() || !PRIVY_APP_ID || !CONTRACTS) return <DemoBridge>{children}</DemoBridge>;

  return (
    <LiveWeb3Provider appId={PRIVY_APP_ID} addresses={CONTRACTS}>
      {children}
    </LiveWeb3Provider>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 Demo bridge                                */
/* -------------------------------------------------------------------------- */

const DEMO_NOTICE = isDemoOnly()
  ? "Demo-only build: all payments are simulated. Live wallet and merchant actions are disabled."
  : `Demo Mode: payments are simulated and do not reach the blockchain. To go live, set ${MISSING_CONFIG.join(", ")} in frontend/.env.local.`;

function DemoBridge({ children }: { children: ReactNode }) {
  const [engine] = useState(() => new DemoEngine());
  // Start signed out so the landing page shows first; "Continue" signs in as the demo user.
  const [signedIn, setSignedIn] = useState(false);
  const [clockTicks, setClockTicks] = useState(0);

  const controller = useVaultController(signedIn ? engine : null);

  const demoFastForward = useCallback(
    (seconds: number) => {
      engine.advanceTime(seconds);
      setClockTicks((ticks) => ticks + 1);
    },
    [engine],
  );

  // Read on every render: fast-forwarding bumps `clockTicks`, which re-renders and refreshes this.
  const clockOffset = engine.clockOffsetSeconds;

  const session = useMemo<VaultSession>(
    () => ({
      mode: "demo",
      ready: true,
      authenticated: signedIn,
      settingUp: false,
      userAddress: signedIn ? engine.address : null,
      displayName: signedIn ? "demo@splitvault.app" : null,
      login: () => setSignedIn(true),
      logout: async () => {
        setSignedIn(false);
      },
      gasMode: "simulated",
      notice: DEMO_NOTICE,
      demoFastForward,
      clockOffset,
    }),
    [signedIn, engine, demoFastForward, clockOffset],
  );

  const value = useMemo<SplitVaultApi>(
    // Fast-forwarding the clock changes derived flags (refundable, finalizable...), so it counts as activity.
    () => ({ ...session, ...controller, activityVersion: controller.activityVersion + clockTicks }),
    [session, controller, clockTicks],
  );
  return <SplitVaultContext.Provider value={value}>{children}</SplitVaultContext.Provider>;
}
