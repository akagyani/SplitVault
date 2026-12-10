"use client";

import { useId, useRef, type KeyboardEvent } from "react";

import { cn } from "@/lib/cn";

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: string;
  /** Shown under the label in smaller type. */
  detail?: string;
}

export interface SegmentedProps<T extends string | number> {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<SegmentedOption<T>>;
  /** Tailwind grid-cols class; defaults to as many columns as options (max 3). */
  columns?: string;
}

/** Radio group drawn as chips. Arrow keys move the selection, only the selected chip is a tab stop. */
export function Segmented<T extends string | number>({ label, value, onChange, options, columns }: SegmentedProps<T>) {
  const labelId = useId();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);

  const move = (event: KeyboardEvent, index: number) => {
    const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
    const back = event.key === "ArrowLeft" || event.key === "ArrowUp";
    if (!forward && !back) return;
    event.preventDefault();
    const next = (index + (forward ? 1 : -1) + options.length) % options.length;
    const option = options[next];
    if (!option) return;
    onChange(option.value);
    refs.current[next]?.focus();
  };

  return (
    <div>
      <span id={labelId} className="mb-1.5 block text-sm font-medium text-ink">
        {label}
      </span>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        className={cn("grid gap-2", columns ?? (options.length >= 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2"))}
      >
        {options.map((option, index) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              ref={(element) => {
                refs.current[index] = element;
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(option.value)}
              onKeyDown={(event) => move(event, index)}
              className={cn(
                "rounded-control border px-3 py-2.5 text-left transition-colors",
                selected
                  ? "border-patina bg-patina-tint text-ink ring-1 ring-patina"
                  : "border-line-strong bg-surface text-ink-soft hover:border-ink-mute hover:text-ink",
              )}
            >
              <span className="block text-[15px] leading-tight font-semibold">{option.label}</span>
              {option.detail ? <span className="mt-0.5 block text-xs leading-snug text-ink-mute">{option.detail}</span> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
