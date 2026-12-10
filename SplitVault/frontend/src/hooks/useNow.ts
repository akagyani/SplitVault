"use client";

import { useSyncExternalStore } from "react";

import { useSplitVault } from "./useSplitVault";

/*
 * One shared 1 Hz clock for every countdown on screen, so ten ticking timers cost one interval.
 * The interval only runs while something is subscribed.
 */
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let current = 0;

const readClock = () => Math.floor(Date.now() / 1000);

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === null) {
    current = readClock();
    timer = setInterval(() => {
      const next = readClock();
      if (next === current) return;
      current = next;
      listeners.forEach((notify) => notify());
    }, 250);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

function getSnapshot(): number {
  // While nothing is subscribed the cached value can be stale, so read the clock directly.
  if (timer === null) current = readClock();
  return current;
}

/**
 * The current unix time in seconds, re-rendering the caller every second. Includes the Demo Mode
 * fast-forward offset, so countdowns jump when the demo clock does. Returns 0 during server rendering.
 */
export function useNow(): number {
  const { clockOffset } = useSplitVault();
  const real = useSyncExternalStore(subscribe, getSnapshot, () => 0);
  return real === 0 ? 0 : real + clockOffset;
}
