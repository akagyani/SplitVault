"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/cn";

const FOCUSABLE =
  'a[href],button,input,select,textarea,[tabindex]';

type OverlayEntry = { layer: HTMLDivElement; panel: HTMLDivElement };
const stack: OverlayEntry[] = [];
let savedPage: { overflow: string; content: HTMLElement | null; wasInert: boolean } | null = null;

function topOverlay() {
  return stack[stack.length - 1];
}

/** Only the most recently opened SplitVault overlay is interactive. */
function syncStack() {
  stack.forEach(({ layer, panel }, index) => {
    const active = index === stack.length - 1;
    layer.inert = !active;
    layer.style.zIndex = String(50 + index);
    panel.setAttribute("aria-modal", active ? "true" : "false");
  });
}

function isVisibleAndEnabled(element: HTMLElement): boolean {
  return !element.matches(":disabled") && !element.closest("[hidden],[inert]")
    && element.getClientRects().length > 0
    && window.getComputedStyle(element).visibility !== "hidden";
}

export interface OverlayProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  /** `modal` is a bottom sheet on phones and a centred dialog on larger screens; `drawer` slides in from the right. */
  variant?: "modal" | "drawer";
  size?: "sm" | "md" | "lg";
  children: ReactNode;
  footer?: ReactNode;
}

const SIZES = { sm: "sm:max-w-sm", md: "sm:max-w-md", lg: "sm:max-w-lg" } as const;

/**
 * Accessible dialog: focus moves in (to `[data-autofocus]` if present), Tab is trapped, Escape and
 * the backdrop close it, background scroll is locked and focus returns to the trigger afterwards.
 */
export function Overlay({ open, onClose, title, description, variant = "modal", size = "md", children, footer }: OverlayProps) {
  const titleId = useId();
  const descriptionId = useId();
  const layerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const panel = panelRef.current;
    const layer = layerRef.current;
    if (!open || !panel || !layer) return;

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const entry = { panel, layer };
    if (stack.length === 0) {
      const content = document.querySelector<HTMLElement>("[data-vault-content]");
      savedPage = { overflow: document.body.style.overflow, content, wasInert: content?.inert ?? false };
      document.body.style.overflow = "hidden";
      if (content) content.inert = true;
    }
    stack.push(entry);
    syncStack();

    const initial = panel.querySelector<HTMLElement>("[data-autofocus]");
    (initial && isVisibleAndEnabled(initial) ? initial : panel).focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (topOverlay() !== entry) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter((item) => item.tabIndex >= 0 && isVisibleAndEnabled(item));
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const active = document.activeElement;
      const isInside = active instanceof HTMLElement && items.includes(active);
      if (!isInside || (event.shiftKey && active === first) || (!event.shiftKey && active === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const wasTop = topOverlay() === entry;
      const index = stack.indexOf(entry);
      if (index !== -1) stack.splice(index, 1);

      if (stack.length === 0 && savedPage) {
        document.body.style.overflow = savedPage.overflow;
        if (savedPage.content) savedPage.content.inert = savedPage.wasInert;
        savedPage = null;
      } else {
        syncStack();
      }

      if (wasTop) {
        const top = topOverlay()?.panel;
        const restore = previous && previous.isConnected && isVisibleAndEnabled(previous)
          && (!top || top.contains(previous)) ? previous : top ?? document.getElementById("main");
        restore?.focus({ preventScroll: true });
      }
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  const drawer = variant === "drawer";

  return createPortal(
    <div ref={layerRef} className={cn("fixed inset-0 z-50 flex", drawer ? "justify-end" : "items-end justify-center sm:items-center")}>
      <div className="absolute inset-0 animate-fade-in bg-ink/55" onMouseDown={onClose} aria-hidden />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cn(
          "relative flex w-full flex-col overflow-hidden bg-surface shadow-sheet outline-none",
          drawer
            ? "h-full animate-drawer-in sm:max-w-md"
            : cn("max-h-[92dvh] animate-sheet-up rounded-t-sheet sm:animate-pop-in sm:rounded-sheet", SIZES[size]),
        )}
      >
        <div className="flex items-start gap-3 px-5 pt-5 pb-3 sm:px-6 sm:pt-6">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-xl leading-tight font-semibold sm:text-[1.375rem]">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-1 text-sm leading-relaxed text-ink-soft">
                {description}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-1.5 -mt-1 grid size-11 shrink-0 place-items-center rounded-full text-ink-soft hover:bg-sunken hover:text-ink"
          >
            <X aria-hidden className="size-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 pb-5 sm:px-6 sm:pb-6">{children}</div>
        {footer ? (
          <div className="border-t border-line bg-canvas/60 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
