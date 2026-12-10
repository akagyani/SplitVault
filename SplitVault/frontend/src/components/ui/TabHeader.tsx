import type { ReactNode } from "react";

/** Title, one plain sentence of what this tab is for, and the tab's main action. */
export function TabHeader({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="max-w-xl">
        <h1 className="text-[1.75rem] leading-tight font-semibold sm:text-4xl">{title}</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-ink-soft sm:text-base">{description}</p>
      </div>
      {action}
    </div>
  );
}

/** Small heading above a group of list items. */
export function ListHeading({ children, count }: { children: ReactNode; count?: number }) {
  return (
    <h2 className="mb-3 flex items-center gap-2 font-sans text-base font-semibold tracking-normal">
      {children}
      {count !== undefined ? (
        <span className="rounded-full bg-sunken px-2 py-0.5 text-xs font-semibold text-ink-soft">{count}</span>
      ) : null}
    </h2>
  );
}
