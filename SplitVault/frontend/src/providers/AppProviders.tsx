"use client";

import type { ReactNode } from "react";

import { ToastProvider } from "@/components/ui/Toaster";
import { ReceiptsProvider } from "@/hooks/useReceipts";
import { Web3Provider } from "./Web3Provider";

/** Everything the UI needs above the page: wallet/session, toasts, saved receipts. */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <Web3Provider>
      <ToastProvider>
        <ReceiptsProvider>{children}</ReceiptsProvider>
      </ToastProvider>
    </Web3Provider>
  );
}
