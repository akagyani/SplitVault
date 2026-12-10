/** Display helpers for time. Money formatting lives in `contracts.ts` (`formatUSDC`). */

/** `522` -> `"08:42"`, `3725` -> `"1:02:05"`. Used for the ticking undo clock. */
export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Coarse while far away (`"2d 4h"`, `"3h 12m"`), a ticking clock inside the last hour (`"12:30"`). */
export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  return formatClock(seconds);
}

/** `60` -> `"every minute"`, `2_592_000` -> `"every 30 days"`. */
export function formatEvery(seconds: number): string {
  if (seconds === 604_800) return "every week";
  const units: Array<[number, string, string]> = [
    [86_400, "day", "days"],
    [3600, "hour", "hours"],
    [60, "minute", "minutes"],
    [1, "second", "seconds"],
  ];
  for (const [size, one, many] of units) {
    if (seconds % size === 0) {
      const count = seconds / size;
      return count === 1 ? `every ${one}` : `every ${count} ${many}`;
    }
  }
  return `every ${seconds} seconds`;
}

/** `120` -> `"2 minutes"`, `3600` -> `"1 hour"`. */
export function formatSpan(seconds: number): string {
  const every = formatEvery(seconds);
  return every.replace(/^every /, "").replace(/^(minute|hour|day|week|second)$/, "1 $1");
}

const dateTime = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
const dateOnly = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
const dayOnly = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

/** `"Dec 8, 2026, 8:10 PM"` */
export function formatDateTime(unixSeconds: number): string {
  return dateTime.format(new Date(unixSeconds * 1000));
}

export function formatDate(unixSeconds: number): string {
  return dateOnly.format(new Date(unixSeconds * 1000));
}

/** `"just now"`, `"5 min ago"`, `"2 h ago"`, otherwise the date. */
export function formatRelative(unixSeconds: number, now: number): string {
  const delta = Math.max(0, now - unixSeconds);
  if (delta < 45) return "just now";
  if (delta < 3600) return `${Math.max(1, Math.round(delta / 60))} min ago`;
  if (delta < 86_400) return `${Math.round(delta / 3600)} h ago`;
  const sameYear = new Date(unixSeconds * 1000).getFullYear() === new Date(now * 1000).getFullYear();
  return sameYear ? dayOnly.format(new Date(unixSeconds * 1000)) : formatDate(unixSeconds);
}
