/** Failures allowed before the first lock. */
export const FAILURES_BEFORE_LOCK = 5;
const BASE_LOCK_MS = 60_000;
/** Cap, so an attacker can't lock a real user out for long by failing on purpose. */
export const MAX_LOCK_MS = 15 * 60_000;
/** Failure counts older than this are forgotten. */
export const FAILURE_WINDOW_MS = 24 * 60 * 60_000;

/**
 * Lock duration after `failedCount` consecutive failures: none for the first 4, then 1 min, 2, 4, 8, capped at 15.
 */
export function lockDurationMs(failedCount: number): number {
  if (failedCount < FAILURES_BEFORE_LOCK) return 0;
  return Math.min(BASE_LOCK_MS * 2 ** (failedCount - FAILURES_BEFORE_LOCK), MAX_LOCK_MS);
}
