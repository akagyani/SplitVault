"use client";

import { PrivyProvider, usePrivy, useWallets, type PrivyClientConfig } from "@privy-io/react-auth";
import { SmartWalletsProvider, useSmartWallets } from "@privy-io/react-auth/smart-wallets";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createWalletClient, custom, type Address } from "viem";

import { SplitVaultContext, useVaultController } from "../hooks/useSplitVault";
import { CHAIN, baseSepolia, type ContractAddresses } from "../lib/contracts";
import { VaultError } from "../lib/errors";
import type { Call, SplitVaultApi, VaultSession } from "../lib/types";
import { VaultClient, createSequentialSender, createVaultPublicClient, type TxSender } from "../lib/vaultClient";

/*
 * Live mode: Privy auth + gasless smart wallet on Base Sepolia.
 *
 * This file is code-split from `Web3Provider.tsx` (loaded with next/dynamic) so that Demo Mode,
 * which never needs Privy, doesn't ship its ~700 kB of wallet code.
 */

/**
 * - Passwordless sign-in only (email + Google): no wallet pickers, no seed phrases.
 * - An embedded wallet is created automatically on first login.
 * - `showWalletUIs: false` hides Privy's transaction-confirmation popups, so the user never sees
 *   gas or hex. (Our own UI shows plain-English confirmations instead.)
 * - Base Sepolia is the only chain.
 *
 * Gasless mode ALSO needs a one-time dashboard setup: Privy Dashboard -> Wallet infrastructure ->
 * Smart wallets -> enable, then add a Bundler URL + Paymaster URL for Base Sepolia (84532).
 * Without it the app falls back to the plain embedded wallet and shows a notice.
 */
const PRIVY_CONFIG: PrivyClientConfig = {
  loginMethods: ["email", "google"],
  defaultChain: baseSepolia,
  supportedChains: [baseSepolia],
  embeddedWallets: {
    ethereum: { createOnLogin: "users-without-wallets" },
    showWalletUIs: false,
  },
  appearance: {
    theme: "light",
    accentColor: "#0052FF",
    landingHeader: "Sign in to SplitVault",
    loginMessage: "No wallet or seed phrase needed.",
    showWalletLoginFirst: false,
  },
};

/** How long to wait for the smart wallet to appear before falling back to the plain embedded wallet. */
const SMART_WALLET_GRACE_MS = 4_000;

const SELF_FUNDED_NOTICE =
  "Gasless transactions aren't set up yet. Enable Smart Wallets and a paymaster for Base Sepolia in the Privy dashboard. Until then, your wallet needs a little Base Sepolia ETH for network fees.";

export interface LiveWeb3ProviderProps {
  appId: string;
  addresses: ContractAddresses;
  children: ReactNode;
}

export function LiveWeb3Provider({ appId, addresses, children }: LiveWeb3ProviderProps) {
  return (
    <PrivyProvider appId={appId} config={PRIVY_CONFIG}>
      <SmartWalletsProvider>
        <LiveBridge addresses={addresses}>{children}</LiveBridge>
      </SmartWalletsProvider>
    </PrivyProvider>
  );
}

function LiveBridge({ addresses, children }: { addresses: ContractAddresses; children: ReactNode }) {
  const { ready, authenticated, user, login, logout } = usePrivy();
  const { wallets } = useWallets();
  const { client: smartClient } = useSmartWallets();

  const publicClient = useMemo(() => createVaultPublicClient(), []);
  const embedded = useMemo(() => wallets.find((wallet) => wallet.walletClientType === "privy"), [wallets]);
  const embeddedAddress = embedded?.address as Address | undefined;
  const smartAddress = smartClient?.account?.address;

  // Senders read the freshest wallet objects at call time, so the sender itself only changes with the address.
  const smartClientRef = useRef(smartClient);
  const embeddedRef = useRef(embedded);
  useEffect(() => {
    smartClientRef.current = smartClient;
    embeddedRef.current = embedded;
  }, [smartClient, embedded]);

  // Give the smart wallet a moment to come up before settling for the plain embedded wallet,
  // so the user's address doesn't flip between the two.
  const [graceOver, setGraceOver] = useState(false);
  useEffect(() => {
    if (!authenticated || smartAddress) {
      setGraceOver(false);
      return;
    }
    const timer = setTimeout(() => setGraceOver(true), SMART_WALLET_GRACE_MS);
    return () => clearTimeout(timer);
  }, [authenticated, smartAddress]);

  const sender = useMemo<TxSender | null>(() => {
    if (!authenticated) return null;

    if (smartAddress) {
      // Smart wallet: approval + action travel as ONE UserOperation; the paymaster pays the gas.
      return {
        address: smartAddress,
        gasMode: "sponsored",
        sendCalls: async (calls: readonly Call[]) => {
          const client = smartClientRef.current;
          if (!client) throw new VaultError("Your wallet is still starting up. Try again in a moment.", "not-ready");
          return client.sendTransaction(
            { calls: calls.map((call) => ({ to: call.to, data: call.data, value: call.value ?? 0n })) },
            { uiOptions: { showWalletUIs: false } },
          );
        },
      };
    }

    if (embeddedAddress && graceOver) {
      // Fallback: plain embedded wallet, one transaction at a time (needs a little ETH for gas).
      return createSequentialSender({
        address: embeddedAddress,
        gasMode: "self-funded",
        send: async (call) => {
          const wallet = embeddedRef.current;
          if (!wallet) throw new VaultError("Your wallet is still starting up. Try again in a moment.", "not-ready");
          await wallet.switchChain(CHAIN.id).catch(() => undefined);
          const provider = await wallet.getEthereumProvider();
          const walletClient = createWalletClient({
            account: embeddedAddress,
            chain: baseSepolia,
            transport: custom(provider),
          });
          return walletClient.sendTransaction({ to: call.to, data: call.data, value: call.value ?? 0n });
        },
        waitForReceipt: (hash) => publicClient.waitForTransactionReceipt({ hash }),
      });
    }

    return null;
  }, [authenticated, smartAddress, embeddedAddress, graceOver, publicClient]);

  const backend = useMemo(
    () => (sender ? new VaultClient({ publicClient, sender, addresses }) : null),
    [sender, publicClient, addresses],
  );
  const controller = useVaultController(backend);

  const displayName = user?.email?.address ?? user?.google?.email ?? null;
  const gasMode = sender?.gasMode ?? (smartAddress ? "sponsored" : "self-funded");
  const notice = sender?.gasMode === "self-funded" ? SELF_FUNDED_NOTICE : null;
  const userAddress = sender?.address ?? null;
  const settingUp = authenticated && !sender;

  const session = useMemo<VaultSession>(
    () => ({
      mode: "live",
      ready,
      authenticated,
      settingUp,
      userAddress,
      displayName,
      login: () => login(),
      logout: async () => {
        await logout();
      },
      gasMode,
      notice,
      clockOffset: 0,
    }),
    [ready, authenticated, settingUp, userAddress, displayName, login, logout, gasMode, notice],
  );

  const value = useMemo<SplitVaultApi>(() => ({ ...session, ...controller }), [session, controller]);
  return <SplitVaultContext.Provider value={value}>{children}</SplitVaultContext.Provider>;
}
