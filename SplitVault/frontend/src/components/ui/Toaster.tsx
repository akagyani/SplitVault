"use client";

import { CircleAlert, CircleCheck, Info, LoaderCircle, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { cn } from "@/lib/cn";

export type ToastKind = "success" | "error" | "info" | "loading";

export interface ToastInput {
  kind: ToastKind;
  title: string;
  description?: string;
  action?: { label: string; onClick: () => void };
  /** Milliseconds before it disappears. Loading toasts stay until updated. */
  duration?: number;
}

export interface ToastApi {
  /** Show a toast and get its id. */
  show: (input: ToastInput) => string;
  /** Replace a toast in place (loading to success, say). Shows it again if it was already dismissed. */
  update: (id: string, input: ToastInput) => void;
  dismiss: (id: string) => void;
}

interface ToastItem extends ToastInput {
  id: string;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const value = useContext(ToastContext);
  if (!value) throw new Error("useToast must be used inside <ToastProvider>.");
  return value;
}

const MAX_VISIBLE = 4;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const dismiss = useCallback((id: string) => setToasts((all) => all.filter((toast) => toast.id !== id)), []);

  const show = useCallback((input: ToastInput) => {
    counter.current += 1;
    const id = `toast-${counter.current}`;
    setToasts((all) => [...all.slice(-(MAX_VISIBLE - 1)), { ...input, id }]);
    return id;
  }, []);

  const update = useCallback((id: string, input: ToastInput) => {
    setToasts((all) =>
      all.some((toast) => toast.id === id)
        ? all.map((toast) => (toast.id === id ? { ...input, id } : toast))
        : [...all.slice(-(MAX_VISIBLE - 1)), { ...input, id }],
    );
  }, []);

  const api = useMemo<ToastApi>(() => ({ show, update, dismiss }), [show, update, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-[calc(6rem_+_env(safe-area-inset-bottom))] z-[60] flex flex-col items-center gap-2 px-4 lg:bottom-6 sm:left-auto sm:right-6 sm:items-end sm:px-0"
      >
        {toasts.map((toast) => (
          <ToastView key={toast.id} toast={toast} dismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

const ICON_CLASS: Record<ToastKind, string> = {
  success: "text-[#6fe3c4]",
  error: "text-[#ff9f96]",
  info: "text-marigold",
  loading: "text-white",
};

function ToastView({ toast, dismiss }: { toast: ToastItem; dismiss: (id: string) => void }) {
  const { id, kind, title, duration } = toast;
  const lifetime = kind === "loading" ? null : (duration ?? (kind === "error" || toast.action ? null : 5500));

  useEffect(() => {
    if (lifetime === null) return;
    const timer = setTimeout(() => dismiss(id), lifetime);
    return () => clearTimeout(timer);
  }, [id, kind, title, lifetime, dismiss]);

  const Icon = kind === "success" ? CircleCheck : kind === "error" ? CircleAlert : kind === "info" ? Info : LoaderCircle;

  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      className="pointer-events-auto flex w-full max-w-sm animate-toast-in items-start gap-3 rounded-2xl bg-ink py-3.5 pl-4 pr-2.5 text-white shadow-toast"
    >
      <Icon
        aria-hidden
        className={cn("mt-0.5 size-5 shrink-0", ICON_CLASS[kind], kind === "loading" && "animate-spin")}
      />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-medium leading-snug">{title}</p>
        {toast.description ? <p className="mt-0.5 text-sm leading-snug text-white/75">{toast.description}</p> : null}
        {toast.action ? (
          <button
            type="button"
            onClick={() => {
              toast.action?.onClick();
              dismiss(id);
            }}
            className="mt-2 rounded text-sm font-semibold text-marigold underline underline-offset-4 hover:text-white"
          >
            {toast.action.label}
          </button>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => dismiss(id)}
        aria-label="Dismiss notification"
        className="grid size-8 shrink-0 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white"
      >
        <X aria-hidden className="size-4" />
      </button>
    </div>
  );
}
