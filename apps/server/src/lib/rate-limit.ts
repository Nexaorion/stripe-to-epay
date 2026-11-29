interface RateBucket {
  count: number;
  resetAt: number;
}

/**
 * Bounded fixed-window in-memory rate limiter with lazy expiration pruning
 * and a hard cap on tracked keys to prevent unbounded memory growth.
 */
export class FixedWindowRateLimiter {
  private readonly buckets = new Map<string, RateBucket>();
  private nextExpiry = Infinity;
  private readonly maxEntries: number;

  constructor(maxEntries = 10_000) {
    this.maxEntries = maxEntries;
  }

  private prune(now: number): void {
    if (this.buckets.size === 0 || now < this.nextExpiry) return;
    let earliest = Infinity;
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
      } else if (bucket.resetAt < earliest) {
        earliest = bucket.resetAt;
      }
    }
    this.nextExpiry = earliest;
  }

  isBlocked(key: string, limit: number): boolean {
    const normalizedKey = key || 'unknown';
    const now = Date.now();
    this.prune(now);
    const existing = this.buckets.get(normalizedKey);
    return Boolean(existing && existing.resetAt > now && existing.count >= limit);
  }

  check(key: string, limit: number, windowMs: number): boolean {
    const normalizedKey = key || 'unknown';
    const now = Date.now();
    this.prune(now);

    const existing = this.buckets.get(normalizedKey);
    if (!existing || existing.resetAt <= now) {
      if (!existing && this.buckets.size >= this.maxEntries) {
        // Evict the oldest inserted entry when at capacity after pruning expired entries.
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey !== undefined) {
          this.buckets.delete(oldestKey);
        }
      }
      const resetAt = now + windowMs;
      this.buckets.set(normalizedKey, { count: 1, resetAt });
      if (resetAt < this.nextExpiry) {
        this.nextExpiry = resetAt;
      }
      return true;
    }

    if (existing.count >= limit) return false;
    existing.count += 1;
    return true;
  }

  reset(key: string): void {
    this.buckets.delete(key || 'unknown');
  }

  clear(): void {
    this.buckets.clear();
    this.nextExpiry = Infinity;
  }
}
