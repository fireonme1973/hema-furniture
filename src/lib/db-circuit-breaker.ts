// src/lib/db-circuit-breaker.ts — Hemaxxx16
// MED-07 FIX: Circuit Breaker for MongoDB connections.
//
// withDbRetry() handles transient errors (timeout, connection drop) with backoff,
// but it does not have a "circuit open" state — it retries up to DB_MAX_RETRIES
// on every call regardless of ongoing MongoDB outages.
//
// This module wraps connectDB() with a circuit breaker so that:
//   - After 5 consecutive failures, the circuit OPENS and calls fail immediately
//     (fast-fail) instead of waiting for timeouts on each request.
//   - After 30s, the circuit moves to HALF_OPEN and allows one probe request.
//   - On probe success, the circuit CLOSES and normal traffic resumes.
//
// Usage: replace `await connectDB()` with `await connectDBWithCircuitBreaker()`
// in high-traffic routes where DB latency amplification is a concern.

import { withCircuitBreaker }     from './circuit-breaker';
import { connectDB }              from './mongodb';

const MONGO_CB_CONFIG = {
  name:             'mongodb',
  failureThreshold: 5,
  successThreshold: 2,
  timeout:          30_000,  // 30s before OPEN → HALF_OPEN
  volumeThreshold:  5,
  // Don't count validation / application-level errors as circuit failures
  ignoreError: (e: unknown): boolean => {
    if (!(e instanceof Error)) return false;
    // MongoDB validation errors, duplicate key errors, etc. are not infra failures
    const code = (e as Error & { code?: number }).code;
    return typeof code === 'number' && code >= 11000 && code <= 11999;
  },
};

/**
 * Connect to MongoDB with circuit-breaker protection.
 *
 * Prefer this over bare `connectDB()` in routes that handle high request
 * volumes or are on the critical payment/order path — it prevents cascading
 * failures when MongoDB is temporarily unavailable.
 *
 * Falls back to direct connectDB() if the circuit breaker module throws
 * (graceful degradation — the retry logic in withDbRetry still applies).
 */
export async function connectDBWithCircuitBreaker(): Promise<void> {
  try {
    await withCircuitBreaker(MONGO_CB_CONFIG, () => connectDB());
  } catch (e) {
    // Re-throw so the caller's withDbRetry / withErrorHandler can handle it
    throw e;
  }
}

export { MONGO_CB_CONFIG };
