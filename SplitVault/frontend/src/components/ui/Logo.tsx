import { cn } from "@/lib/cn";

/** A vault dial cut in half: the two halves drift apart, which is what splitting a payment does. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn("size-8", className)}>
      <rect width="32" height="32" rx="9" fill="#0e7c66" />
      <path d="M15 8a8 8 0 0 0 0 16z" fill="#fff" />
      <path d="M17 8a8 8 0 0 1 0 16z" fill="#f5b82e" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark />
      <span className="font-display text-[1.375rem] leading-none font-bold tracking-tight">SplitVault</span>
    </span>
  );
}
