"use client";

import { Minus, Plus } from "lucide-react";
import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from "react";

import { cn } from "@/lib/cn";

interface FieldFrameProps {
  label: string;
  /** Right-aligned next to the label: a quick-fill button, a counter. */
  action?: ReactNode;
  hint?: ReactNode;
  error?: string | null;
}

const CONTROL =
  "h-12 w-full rounded-control border bg-surface px-3.5 text-[15px] text-ink placeholder:text-ink-mute/80 transition-colors focus-visible:outline-offset-0";
const border = (error?: string | null) => (error ? "border-signal" : "border-line-strong hover:border-ink-mute");

function Frame({
  id,
  label,
  action,
  hint,
  error,
  children,
}: FieldFrameProps & { id: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 flex min-h-7 items-end justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-ink">
          {label}
        </label>
        {action}
      </div>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-1.5 text-sm text-signal-strong">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="mt-1.5 text-sm leading-snug text-ink-mute">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

const describedBy = (id: string, error?: string | null, hint?: ReactNode) =>
  error ? `${id}-error` : hint ? `${id}-hint` : undefined;

/* ----------------------------------- Text ---------------------------------- */

export type TextFieldProps = FieldFrameProps & Omit<InputHTMLAttributes<HTMLInputElement>, "className">;

export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, action, hint, error, id: idProp, ...input },
  ref,
) {
  const generated = useId();
  const id = idProp ?? generated;
  return (
    <Frame id={id} label={label} action={action} hint={hint} error={error}>
      <input
        ref={ref}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        className={cn(CONTROL, border(error))}
        {...input}
      />
    </Frame>
  );
});

/* ---------------------------------- Amount --------------------------------- */

export interface AmountFieldProps extends FieldFrameProps {
  value: string;
  onValueChange: (value: string) => void;
  id?: string;
  placeholder?: string;
  autoFocus?: boolean;
}

/** Dollar input: only digits and one decimal point (up to 6 places, the token's precision). */
export const AmountField = forwardRef<HTMLInputElement, AmountFieldProps>(function AmountField(
  { label, action, hint, error, value, onValueChange, id: idProp, placeholder = "0.00", autoFocus },
  ref,
) {
  const generated = useId();
  const id = idProp ?? generated;
  return (
    <Frame id={id} label={label} action={action} hint={hint} error={error}>
      <div className="relative">
        <span aria-hidden className="pointer-events-none absolute inset-y-0 left-3.5 grid place-items-center text-ink-mute">
          $
        </span>
        <input
          ref={ref}
          id={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder={placeholder}
          value={value}
          data-autofocus={autoFocus ? "" : undefined}
          onChange={(event) => {
            const next = event.target.value.replace(/,/g, "");
            if (next === "" || /^\d*\.?\d{0,6}$/.test(next)) onValueChange(next);
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, error, hint)}
          className={cn(CONTROL, border(error), "pl-8 pr-16 font-medium tabular-nums")}
        />
        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3.5 grid place-items-center text-sm text-ink-mute">
          USDC
        </span>
      </div>
    </Frame>
  );
});

/* ---------------------------------- Stepper -------------------------------- */

export interface StepperFieldProps extends FieldFrameProps {
  value: number;
  onValueChange: (value: number) => void;
  min: number;
  max: number;
  unit?: string;
  id?: string;
}

export function StepperField({ label, action, hint, error, value, onValueChange, min, max, unit, id: idProp }: StepperFieldProps) {
  const generated = useId();
  const id = idProp ?? generated;
  const clamp = (next: number) => Math.min(max, Math.max(min, next));

  const button = "grid h-full w-12 shrink-0 place-items-center text-ink-soft hover:bg-sunken hover:text-ink disabled:opacity-40";
  return (
    <Frame id={id} label={label} action={action} hint={hint} error={error}>
      <div className={cn("flex h-12 items-stretch overflow-hidden rounded-control border bg-surface", border(error))}>
        <button type="button" className={button} aria-label={`Decrease ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onValueChange(clamp(value - 1))}>
          <Minus aria-hidden className="size-4" />
        </button>
        <div className="flex flex-1 items-center justify-center gap-1.5">
          <input
            id={id}
            inputMode="numeric"
            value={Number.isFinite(value) ? String(value) : ""}
            onChange={(event) => {
              const digits = event.target.value.replace(/\D/g, "");
              onValueChange(digits === "" ? min : clamp(Number(digits)));
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy(id, error, hint)}
            className="w-10 bg-transparent text-center text-[15px] font-medium tabular-nums outline-none focus-visible:outline-offset-4"
          />
          {unit ? <span className="text-sm text-ink-mute">{unit}</span> : null}
        </div>
        <button type="button" className={button} aria-label={`Increase ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onValueChange(clamp(value + 1))}>
          <Plus aria-hidden className="size-4" />
        </button>
      </div>
    </Frame>
  );
}

/** Small pill button for the `action` slot ("Use Demo Vendor"). */
export function QuickFill({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-full bg-patina-tint px-3 py-1.5 text-sm leading-none font-semibold text-patina-strong hover:bg-[#cde8e0]"
    >
      {children}
    </button>
  );
}
