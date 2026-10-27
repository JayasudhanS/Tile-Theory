/*
  A small in-process rate limiter.

  In-memory is the right size for this: one backend process serving one
  showroom. Redis would be a dependency to run, monitor and pay for, to solve a
  problem this deployment does not have. If Tile Theory ever runs multiple instances
  this needs replacing — that is the trade being made, written down.

  Its real job is login: without it, a catalogue's staff passwords are open to
  unlimited guessing from anywhere that can reach the API.
*/

interface Bucket { count: number; resetAt: number }

const buckets = new Map<string, Bucket>()

/* Keep the map from growing without bound on a long-running server. */
setInterval(() => {
  const now = Date.now()
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt < now) buckets.delete(key)
  }
}, 60_000).unref()

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  retryAfterSeconds: number
}

export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now()
  const existing = buckets.get(key)

  if (!existing || existing.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true, remaining: limit - 1, retryAfterSeconds: 0 }
  }

  existing.count += 1
  if (existing.count > limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    }
  }
  return { allowed: true, remaining: limit - existing.count, retryAfterSeconds: 0 }
}

/** Clears a bucket — called after a successful login so one typo doesn't linger. */
export function clearRateLimit(key: string): void {
  buckets.delete(key)
}
